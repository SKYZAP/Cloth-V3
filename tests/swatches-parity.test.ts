import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { guessFormat, SwatchService } from '../src/main/swatches/swatches'
import { swatchFileName } from '../src/shared/swatches'
import { makeServices } from './helpers'

let stop: (() => Promise<void>) | null = null
afterEach(async () => {
  await stop?.()
  stop = null
})

async function started() {
  const { services } = makeServices()
  services.settings.update({ swatchPort: 22000 + Math.floor(Math.random() * 18000), swatchNetwork: false })
  await services.swatches.restart()
  stop = () => services.swatches.stop()
  return services.swatches
}

describe('swatches Claude Artifacts parity', () => {
  it('detects react and mermaid formats and generates proper filenames', () => {
    expect(guessFormat(`import { useState } from 'react'\nexport default function App() { return <div>Hi</div> }`)).toBe('react')
    expect(guessFormat(`flowchart TD\n  A[Start] --> B[End]`)).toBe('mermaid')
    expect(guessFormat(`sequenceDiagram\n  Alice->>Bob: Hello`)).toBe('mermaid')
    expect(swatchFileName({ title: 'Budget Planner', format: 'react' })).toBe('budget-planner.tsx')
    expect(swatchFileName({ title: 'Auth Flow', format: 'mermaid' })).toBe('auth-flow.mmd')
  })

  it('keeps real version history and supports surgical patches on non-mockup swatches', async () => {
    const sw = await started()
    const v1 = sw.publish({ title: 'Counter', content: '<!doctype html><h1>Count: 0</h1>' })
    expect(v1.version).toBe(1)
    expect(sw.listVersions(v1.id)).toEqual([1])

    const v2 = sw.publish({
      id: v1.id,
      patches: [{ old: 'Count: 0', new: 'Count: 42' }]
    })
    expect(v2.version).toBe(2)
    expect(v2.format).toBe('html')
    expect(sw.listVersions(v1.id)).toEqual([1, 2])
    expect(sw.content(v1.id, 1)).toContain('Count: 0')
    expect(sw.content(v1.id, 2)).toContain('Count: 42')

    const url = sw.links(v1.id)[0].url
    const htmlLatest = await (await fetch(url)).text()
    const htmlV1 = await (await fetch(`${url}?v=1`)).text()
    expect(htmlLatest).toContain('Count: 42')
    expect(htmlLatest).toContain('window.clothStorage')
    expect(htmlLatest).toContain('cloth:swatch-error')
    expect(htmlV1).toContain('Count: 0')

    expect(() => sw.publish({ id: v1.id, patches: [{ old: 'NO_MATCH', new: 'x' }] })).toThrow(/not found/)
    const dup = sw.publish({ title: 'Dup', content: 'foo bar foo' })
    expect(() => sw.publish({ id: dup.id, patches: [{ old: 'foo', new: 'baz' }] })).toThrow(/multiple places/)
  })

  it('compiles React TSX/JSX swatches with Sucrase, importmap, Tailwind, and compile-error reporting', async () => {
    const sw = await started()
    const app = sw.publish({
      title: 'Mini Dashboard',
      format: 'react',
      content: `
import { useState } from 'react'
import { Sparkles } from 'lucide-react'
export default function App() {
  const [n, setN] = useState<number>(1)
  return <button onClick={() => setN(n + 1)}><Sparkles /> {n}</button>
}
`
    })
    const url = sw.links(app.id)[0].url
    const res = await fetch(url)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('cdn.tailwindcss.com')
    expect(html).toContain('type="importmap"')
    expect(html).toContain('lucide-react')
    expect(html).toContain('ClothErrorBoundary')
    expect(html).not.toContain('useState<number>')

    const broken = sw.publish({ title: 'Broken', format: 'react', content: 'export default function App() { return <div> }' })
    const brokenHtml = await (await fetch(sw.links(broken.id)[0].url)).text()
    expect(brokenHtml).toContain('React swatch failed to compile')
    expect(brokenHtml).toContain('__clothReportError')
  })

  it('serves 3D previews with their 3D library, so they need no internet', async () => {
    const sw = await started()
    const s = sw.publish({ title: 'Box', format: '3d', content: 'part = box(1, 1, 1)' })
    const page = new URL(sw.links(s.id)[0].url)
    const html = await (await fetch(page)).text()
    expect(html).not.toContain('esm.sh')
    const imports = JSON.parse(/<script type="importmap">(.+?)<\/script>/.exec(html)![1]).imports as Record<string, string>
    const seen = new Set<string>()
    const load = async (url: string) => {
      if (seen.has(url)) return
      seen.add(url)
      const res = await fetch(url)
      expect(res.status, url).toBe(200)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      for (const [, spec] of (await res.text()).matchAll(/from\s*["']([^"']+)["']/g)) if (spec.startsWith('.')) await load(new URL(spec, url).href)
    }
    for (const [, spec] of html.matchAll(/from '(three[^']*)'/g)) await load(new URL(imports[spec] ?? spec.replace('three/addons/', imports['three/addons/']), page).href)
    expect(seen.size).toBe(5)
    expect((await fetch(new URL('/lib/three/package.json', page))).status).toBe(404)
  })

  it('renders Mermaid diagram swatches with zoom/download controls and error bridge', async () => {
    const sw = await started()
    const diag = sw.publish({
      title: 'System Flow',
      content: 'flowchart LR\n  Client --> Server --> DB'
    })
    expect(diag.format).toBe('mermaid')
    const html = await (await fetch(sw.links(diag.id)[0].url)).text()
    expect(html).toContain('mermaid.esm.min.mjs')
    expect(html).toContain('Download SVG')
    expect(html).toContain('cloth:swatch-error')
  })

  it('provides secret-authenticated per-swatch persistent KV storage over HTTP', async () => {
    const sw = await started()
    const s = sw.publish({ title: 'Notes App', content: '<!doctype html><p>ok</p>' })
    const storageUrl = `${sw.links(s.id)[0].url}/storage`

    const opt = await fetch(storageUrl, { method: 'OPTIONS' })
    expect(opt.status).toBe(204)
    expect(opt.headers.get('access-control-allow-origin')).toBe('*')

    const put = await fetch(storageUrl, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'todos', value: ['ship', 'test'] })
    })
    expect(put.status).toBe(200)

    const got = (await (await fetch(`${storageUrl}?key=todos`)).json()) as { value: string[] }
    expect(got.value).toEqual(['ship', 'test'])

    const keys = (await (await fetch(storageUrl)).json()) as { keys: string[] }
    expect(keys.keys).toEqual(['todos'])

    const del = await fetch(`${storageUrl}?key=todos`, { method: 'DELETE' })
    expect(del.status).toBe(204)
    const after = (await (await fetch(`${storageUrl}?key=todos`)).json()) as { value: unknown }
    expect(after.value).toBeNull()

    const bad = await fetch(storageUrl.replace(/\/[\w-]+\/storage$/, '/' + 'z'.repeat(24) + '/storage'))
    expect(bad.status).toBe(404)
  })

  it('compiles 3D Sculta swatches to binary GLB and serves an interactive Three.js viewer', async () => {
    const sw = await started()
    const m3d = sw.publish({
      title: 'Steel Flange',
      format: '3d',
      content: `
units("mm")
flange = box(30, 20, 4, z0=0) | bevel(vertical, 2, segs=3) | cut(cyl(4, 10))
  | mat("steel", color=(0.6, 0.7, 0.8), metallic=0.9, roughness=0.25)
`
    })
    expect(m3d.format).toBe('3d')
    expect(swatchFileName({ title: 'Steel Flange', format: '3d' })).toBe('steel-flange.sculta')

    const url = sw.links(m3d.id)[0].url
    const html = await (await fetch(url)).text()
    expect(html).toContain('OrbitControls')
    expect(html).toContain('GLTFLoader')
    expect(html).toContain('/model.glb?v=1')

    const glbRes = await fetch(`${url}/model.glb?v=1`)
    expect(glbRes.status).toBe(200)
    expect(glbRes.headers.get('content-type')).toBe('model/gltf-binary')
    const glbBytes = new Uint8Array(await glbRes.arrayBuffer())
    expect(Buffer.from(glbBytes.slice(0, 4)).toString('ascii')).toBe('glTF')
    expect(glbBytes.byteLength).toBeGreaterThan(200)
  })

  it('snapshots published swatches and workspace HTML files over a confined local server with console errors', async () => {
    const { services } = makeServices()
    const seenUrls: string[] = []
    const fakePng = Buffer.from('fake-png-bytes')
    const sw = new SwatchService(
      services.ctx,
      services.settings,
      async () => fakePng,
      async (url, _w, _h) => {
        seenUrls.push(url)
        const res = await fetch(url)
        expect(res.status).toBe(200)
        expect(await res.text()).toContain('hello-3d')
        return { png: fakePng, errors: ['WebGL warning: shader test'] }
      }
    )
    services.settings.update({ swatchPort: 24000 + Math.floor(Math.random() * 14000), swatchNetwork: false })
    await services.swatches.stop()
    await sw.restart()
    stop = () => sw.stop()

    const s = sw.publish({ title: 'Scene', content: '<!doctype html><p>hello-3d</p>' })
    const shot1 = await sw.snapshotSwatch(s.id, { query: 'preview=1&seed=7', width: 1280, height: 720 })
    expect(shot1.png.equals(fakePng)).toBe(true)
    expect(shot1.errors).toEqual(['WebGL warning: shader test'])
    expect(seenUrls[0]).toContain('preview=1&seed=7')

    const ws = mkdtempSync(join(tmpdir(), 'cloth-ws-html-'))
    try {
      writeFileSync(join(ws, 'scene.html'), '<!doctype html><div>hello-3d</div>')
      const shot2 = await sw.snapshotWorkspaceHtml(ws, 'scene.html', { query: 'preview=1' })
      expect(shot2.png.equals(fakePng)).toBe(true)
      expect(shot2.errors).toEqual(['WebGL warning: shader test'])
      expect(seenUrls[1]).toContain('/scene.html?preview=1')

      await expect(sw.snapshotWorkspaceHtml(ws, '../outside.html')).rejects.toThrow()
    } finally {
      rmSync(ws, { recursive: true, force: true })
    }
  })
})
