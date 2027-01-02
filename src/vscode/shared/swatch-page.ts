import type { SwatchEvent, SwatchLink, SwatchServerStatus } from '@shared/swatches'

export function localPage(status: SwatchServerStatus, links: SwatchLink[]): URL {
  if (!status.running) throw new Error(status.error ?? 'Cloth isn’t serving swatches right now. Restart Cloth, then try again.')
  const link = links.find((l) => l.kind === 'local')
  const url = link && URL.parse(link.url)
  if (!url || url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Cloth has no address for this swatch on this computer')
  return url
}

export const pageMoved = (event: SwatchEvent, id: string): boolean => event.type === 'status' || (event.type === 'changed' && (event.id === null || event.id === id))

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

const shell = (csp: string, title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${csp}">
<title>${escape(title)}</title>
<style>html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; } iframe { display: block; width: 100%; height: 100%; border: 0; background: #fff; } p { padding: 24px; }</style>
</head>
<body>${body}</body>
</html>`

export function framePage(title: string, page: URL, load: number): string {
  const url = new URL(page)
  url.searchParams.set('load', String(load))
  return shell(`; frame-src ${url.origin}`, title, `<iframe src="${escape(url.href)}" title="${escape(title)}" sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads allow-pointer-lock"></iframe>`)
}

export const mockupPage = (title: string, html: string): string => shell('; img-src data:; font-src data:', title, `<iframe srcdoc="${escape(html)}" title="${escape(title)}" sandbox=""></iframe>`)

export const messagePage = (title: string, message: string): string => shell('', title, `<p>${escape(message)}</p>`)
