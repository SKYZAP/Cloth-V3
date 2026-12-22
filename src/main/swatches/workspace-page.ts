import { createServer, type IncomingMessage } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { confine } from '../agent/workspace'

export function local(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? ''
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'
}

function mimeFor(p: string): string {
  switch (extname(p).toLowerCase()) {
    case '.html':
    case '.htm':
      return 'text/html; charset=utf-8'
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8'
    case '.css':
      return 'text/css; charset=utf-8'
    case '.json':
      return 'application/json; charset=utf-8'
    case '.svg':
      return 'image/svg+xml'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    case '.glb':
      return 'model/gltf-binary'
    case '.gltf':
      return 'model/gltf+json'
    case '.wav':
      return 'audio/wav'
    case '.wasm':
      return 'application/wasm'
    case '.hdr':
    case '.exr':
    case '.bin':
      return 'application/octet-stream'
    default:
      return 'application/octet-stream'
  }
}

export async function serveWorkspacePage<T>(workspace: string, relPath: string, query: string | undefined, use: (url: string) => Promise<T>): Promise<T> {
  const abs = await confine(workspace, relPath)
  if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`File not found: ${relPath}`)
  const rootDir = dirname(abs)
  const entryName = basename(abs)
  const tmpSrv = createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
    if (!local(req)) return void res.writeHead(403).end()
    const u = new URL(req.url ?? '/', 'http://127.0.0.1')
    const reqRel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || entryName
    void confine(workspace, join(rootDir, reqRel))
      .then((fileAbs) => {
        if (!existsSync(fileAbs) || !statSync(fileAbs).isFile()) return void res.writeHead(404).end('Not found')
        const data = readFileSync(fileAbs)
        res.writeHead(200, { 'content-type': mimeFor(fileAbs), 'cache-control': 'no-store' }).end(req.method === 'HEAD' ? undefined : data)
      })
      .catch(() => void res.writeHead(403).end('Forbidden'))
  })

  const port = await new Promise<number>((resolve, reject) => {
    tmpSrv.once('error', reject)
    tmpSrv.listen(0, '127.0.0.1', () => {
      const addr = tmpSrv.address()
      resolve(typeof addr === 'object' && addr ? addr.port : 0)
    })
  })

  try {
    const extra = query?.trim().replace(/^\?/, '')
    return await use(`http://127.0.0.1:${port}/${encodeURIComponent(entryName)}${extra ? `?${extra}` : ''}`)
  } finally {
    await new Promise<void>((r) => tmpSrv.close(() => r()))
  }
}
