import * as vscode from 'vscode'
import { randomBytes } from 'node:crypto'

export function scriptPage(webview: vscode.Webview, files: vscode.Uri, name: 'webview' | 'document', title: string): string {
  const nonce = randomBytes(18).toString('base64')
  const src = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(files, file)).toString()
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${src(`${name}.css`)}">
<title>${title}</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${src(`${name}.js`)}"></script>
</body>
</html>`
}
