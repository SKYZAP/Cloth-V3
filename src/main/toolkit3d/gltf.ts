import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Document, getBounds, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, prune, quantize, weld } from '@gltf-transform/functions'
import { formatBytes, resolveReadTarget, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { decodeImageRgba } from './pbr'
import { encodePngRgba, resizeRgba } from './png'

export function createIo(): NodeIO {
  return new NodeIO().registerExtensions(ALL_EXTENSIONS)
}

interface MeshStats {
  meshes: number
  primitives: number
  triangles: number
  vertices: number
  min: [number, number, number]
  max: [number, number, number]
  hasBounds: boolean
}

function collectMeshStats(doc: Document): MeshStats {
  const meshes = doc.getRoot().listMeshes()
  let primitives = 0
  let triangles = 0
  let vertices = 0
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let hasBounds = false

  for (const mesh of meshes) {
    for (const prim of mesh.listPrimitives()) {
      primitives++
      const pos = prim.getAttribute('POSITION')
      const idx = prim.getIndices()
      if (pos) vertices += pos.getCount()
      const mode = prim.getMode()
      if (mode === 4) {
        if (idx) triangles += Math.floor(idx.getCount() / 3)
        else if (pos) triangles += Math.floor(pos.getCount() / 3)
      } else if (mode === 5 || mode === 6) {
        const count = idx ? idx.getCount() : pos ? pos.getCount() : 0
        if (count >= 3) triangles += count - 2
      }
    }
  }

  for (const scene of doc.getRoot().listScenes()) {
    const b = getBounds(scene)
    if (b.min.every(Number.isFinite) && b.max.every(Number.isFinite)) {
      hasBounds = true
      for (let a = 0; a < 3; a++) {
        if (b.min[a] < min[a]) min[a] = b.min[a]
        if (b.max[a] > max[a]) max[a] = b.max[a]
      }
    }
  }
  if (!hasBounds) {
    for (const mesh of meshes) {
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION')
        if (!pos) continue
        const pMin = pos.getMin([0, 0, 0])
        const pMax = pos.getMax([0, 0, 0])
        if (pMin && pMax) {
          hasBounds = true
          for (let a = 0; a < 3; a++) {
            if (pMin[a] < min[a]) min[a] = pMin[a]
            if (pMax[a] > max[a]) max[a] = pMax[a]
          }
        }
      }
    }
  }
  return { meshes: meshes.length, primitives, triangles, vertices, min, max, hasBounds }
}

function fmtVec(v: [number, number, number]): string {
  return `(${v.map((n) => n.toFixed(3)).join(', ')})`
}

export async function gltfInspect(
  relPath: string,
  workspace: string | null,
  extraRoots?: string[]
): Promise<ToolkitToolOutput> {
  const target = await resolveReadTarget(relPath, workspace, extraRoots)
  const raw = await readFile(target.absPath)
  const info = await stat(target.absPath)
  const io = createIo()
  const doc = await io.readBinary(new Uint8Array(raw))
  const stats = collectMeshStats(doc)

  const materials = doc.getRoot().listMaterials()
  const textures = doc.getRoot().listTextures()
  const animations = doc.getRoot().listAnimations()

  const lines = [
    `GLTF inspect '${target.displayPath}' (${formatBytes(info.size)})`,
    `Geometry: meshes=${stats.meshes}, primitives(drawCalls)=${stats.primitives}, triangles=${stats.triangles}, vertices=${stats.vertices}`
  ]
  if (stats.hasBounds) {
    const size: [number, number, number] = [
      stats.max[0] - stats.min[0],
      stats.max[1] - stats.min[1],
      stats.max[2] - stats.min[2]
    ]
    lines.push(`Bounds: min=${fmtVec(stats.min)} max=${fmtVec(stats.max)} size=${fmtVec(size)} m`)
  }
  lines.push(
    `Materials (${materials.length}): ${materials.length ? materials.map((m) => m.getName() || 'unnamed').slice(0, 12).join(', ') : 'none'}`
  )
  if (textures.length) {
    const texDesc = textures.slice(0, 10).map((t) => {
      const sz = t.getSize()
      const name = t.getName() || t.getMimeType() || 'tex'
      return sz ? `${name} (${sz[0]}x${sz[1]})` : name
    })
    lines.push(`Textures (${textures.length}): ${texDesc.join(', ')}`)
  } else {
    lines.push('Textures (0): none')
  }
  if (animations.length) {
    const animDesc = animations.map((a) => {
      let maxTime = 0
      for (const s of a.listSamplers()) {
        const inp = s.getInput()
        const mx = inp?.getMax([0])?.[0] ?? 0
        if (mx > maxTime) maxTime = mx
      }
      return `${a.getName() || 'clip'} (${maxTime.toFixed(2)}s)`
    })
    lines.push(`Animations (${animations.length}): ${animDesc.join(', ')}`)
  } else {
    lines.push('Animations (0): none')
  }
  return { text: lines.join('\n'), images: [], files: [] }
}

function downscaleDocumentTextures(doc: Document, maxTextureSize: number): number {
  let resized = 0
  for (const tex of doc.getRoot().listTextures()) {
    const raw = tex.getImage()
    const size = tex.getSize()
    if (!raw || !size) continue
    const [w, h] = size
    const maxDim = Math.max(w, h)
    if (maxDim <= maxTextureSize) continue
    const scale = maxTextureSize / maxDim
    const dstW = Math.max(1, Math.round(w * scale))
    const dstH = Math.max(1, Math.round(h * scale))
    const decoded = decodeImageRgba(Buffer.from(raw))
    const small = resizeRgba(decoded.data, decoded.width, decoded.height, dstW, dstH)
    tex.setImage(new Uint8Array(encodePngRgba(dstW, dstH, small)))
    tex.setMimeType('image/png')
    resized++
  }
  return resized
}

export async function gltfOptimize(
  args: { path: string; outPath: string; maxTextureSize?: number; quantize?: boolean; weld?: boolean },
  ioOpts: ToolkitIoOpts
): Promise<ToolkitToolOutput> {
  const src = await resolveReadTarget(args.path, ioOpts.workspace, ioOpts.extraRoots)
  const dst = await resolveWriteTarget(args.outPath, ioOpts)

  const beforeBuf = await readFile(src.absPath)
  const gltfIo = createIo()
  const doc = await gltfIo.readBinary(new Uint8Array(beforeBuf))
  const beforeStats = collectMeshStats(doc)

  const transforms = [dedup(), prune({ keepAttributes: true })]
  if (args.weld !== false) transforms.push(weld())
  if (args.quantize !== false) transforms.push(quantize())
  await doc.transform(...transforms)

  const maxTex = args.maxTextureSize !== undefined ? Math.max(64, Math.min(4096, Math.round(args.maxTextureSize))) : 1024
  const resized = downscaleDocumentTextures(doc, maxTex)

  const afterBytes = await gltfIo.writeBinary(doc)
  const afterStats = collectMeshStats(doc)
  await mkdir(dirname(dst.absPath), { recursive: true })
  await writeFile(dst.absPath, afterBytes)
  if (dst.inWorkspace) ioOpts.onFile?.(dst.absPath)

  const beforeLen = beforeBuf.length
  const afterLen = afterBytes.length
  const savedPct = beforeLen > 0 ? ((beforeLen - afterLen) / beforeLen) * 100 : 0
  return {
    text: [
      `OK optimized '${src.displayPath}' → '${dst.displayPath}'`,
      `Size: ${formatBytes(beforeLen)} → ${formatBytes(afterLen)} (${savedPct >= 0 ? `-${savedPct.toFixed(1)}%` : `+${Math.abs(savedPct).toFixed(1)}%`})`,
      `Geometry: triangles ${beforeStats.triangles} → ${afterStats.triangles}, drawCalls ${beforeStats.primitives} → ${afterStats.primitives}, texturesResized=${resized}`
    ].join('\n'),
    images: [],
    files: [dst.absPath]
  }
}
