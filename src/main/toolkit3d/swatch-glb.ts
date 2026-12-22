import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { resolveReadTarget } from './io'

const MAX_GLB_BYTES = 25 * 1024 * 1024
const GLB_MAGIC = 0x46546c67

export async function readWorkspaceGlb(
  workspace: string,
  extraRoots: string[] | undefined,
  relPath: string
): Promise<{ bytes: Uint8Array; relPath: string }> {
  const target = await resolveReadTarget(relPath, workspace, extraRoots)
  if (extname(target.absPath).toLowerCase() !== '.glb') {
    throw new Error(`Expected a .glb file, got '${target.displayPath}'`)
  }
  const info = await stat(target.absPath)
  if (info.size > MAX_GLB_BYTES) {
    throw new Error(`GLB file is ${(info.size / (1024 * 1024)).toFixed(1)} MB; limit is 25 MB`)
  }
  const buf = await readFile(target.absPath)
  if (buf.length < 12 || buf.readUInt32LE(0) !== GLB_MAGIC) {
    throw new Error(`'${target.displayPath}' is not a valid binary .glb file`)
  }
  return { bytes: new Uint8Array(buf), relPath: target.displayPath }
}
