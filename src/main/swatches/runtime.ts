import { transform } from 'sucrase'
import type { SwatchPatch } from '@shared/swatches'

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const safeScriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

/**
 * Runtime bridge injected into HTML, React, and Mermaid swatches:
 * 1. Captures uncaught runtime errors & unhandled rejections and posts `cloth:swatch-error` to the parent frame.
 * 2. Exposes `window.clothStorage` (`get`, `set`, `remove`, `keys`, `clear`) backed by the swatch's own
 *    secret-keyed HTTP storage endpoint so interactive apps keep state inside sandboxed opaque-origin frames
 *    and across desktop/LAN devices.
 */
export function swatchBridgeScript(swatchId: string, storageUrl: string | null): string {
  return `<script>(function(){
var SID=${safeScriptJson(swatchId)};
var STORE=${safeScriptJson(storageUrl)};
function report(msg,stack){
  try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:'cloth:swatch-error',swatchId:SID,message:String(msg||'Runtime error').slice(0,1200),stack:stack?String(stack).slice(0,2000):''},'*');}}catch(_){}
}
window.__clothReportError=report;
window.addEventListener('error',function(e){
  var err=e&&e.error;
  report((err&&err.message)||(e&&e.message)||'Uncaught error',err&&err.stack);
});
window.addEventListener('unhandledrejection',function(e){
  var r=e&&e.reason;
  report((r&&r.message)||String(r||'Unhandled promise rejection'),r&&r.stack);
});
if(STORE){
  async function req(method,path,body){
    var res=await fetch(STORE+(path||''),{method:method,headers:body!==undefined?{'content-type':'application/json'}:undefined,body:body!==undefined?JSON.stringify(body):undefined});
    if(!res.ok)throw new Error('clothStorage HTTP '+res.status);
    return res.status===204?undefined:res.json();
  }
  window.clothStorage={
    async get(key){var d=await req('GET','?key='+encodeURIComponent(String(key)));return d&&'value' in d?d.value:null;},
    async set(key,value){await req('PUT','',{key:String(key),value:value});return value;},
    async remove(key){await req('DELETE','?key='+encodeURIComponent(String(key)));},
    async keys(){var d=await req('GET','');return d&&Array.isArray(d.keys)?d.keys:[];},
    async clear(){await req('DELETE','');}
  };
}
})();</script>`
}

/** Inject the Cloth bridge script into an HTML document right after <head> (or at the start). */
export function injectHtmlBridge(html: string, swatchId: string, storageUrl: string | null): string {
  const bridge = swatchBridgeScript(swatchId, storageUrl)
  if (/<head(\s[^>]*)?>/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n${bridge}`)
  if (/<html(\s[^>]*)?>/i.test(html)) return html.replace(/<html(\s[^>]*)?>/i, (m) => `${m}\n<head>${bridge}</head>`)
  return `${bridge}\n${html}`
}

const IMPORT_MAP = {
  imports: {
    react: 'https://esm.sh/react@19.1.0',
    'react-dom': 'https://esm.sh/react-dom@19.1.0',
    'react-dom/client': 'https://esm.sh/react-dom@19.1.0/client',
    'react/jsx-runtime': 'https://esm.sh/react@19.1.0/jsx-runtime',
    'react/jsx-dev-runtime': 'https://esm.sh/react@19.1.0/jsx-runtime',
    'lucide-react': 'https://esm.sh/lucide-react@0.511.0?external=react',
    recharts: 'https://esm.sh/recharts@2.15.3?external=react,react-dom',
    'framer-motion': 'https://esm.sh/framer-motion@12.12.1?external=react,react-dom',
    'motion/react': 'https://esm.sh/motion@12.12.1/react?external=react,react-dom',
    d3: 'https://esm.sh/d3@7.9.0',
    three: 'https://esm.sh/three@0.176.0',
    lodash: 'https://esm.sh/lodash-es@4.17.21',
    mathjs: 'https://esm.sh/mathjs@14.4.0',
    papaparse: 'https://esm.sh/papaparse@5.5.2',
    'chart.js': 'https://esm.sh/chart.js@4.4.9',
    clsx: 'https://esm.sh/clsx@2.1.1',
    'date-fns': 'https://esm.sh/date-fns@4.1.0'
  }
}

/** Rewrite bare npm specifiers not in IMPORT_MAP to esm.sh so arbitrary React/JS libraries work seamlessly. */
function rewriteBareImports(code: string): string {
  const known = new Set(Object.keys(IMPORT_MAP.imports))
  return code.replace(/(from\s+|import\s*\(\s*)(['"])([^'"\s]+)\2/g, (full, prefix: string, quote: string, spec: string) => {
    if (known.has(spec) || spec.startsWith('.') || spec.startsWith('/') || /^https?:|^data:|^blob:/.test(spec)) return full
    const pkg = encodeURI(spec)
    return `${prefix}${quote}https://esm.sh/${pkg}?external=react,react-dom${quote}`
  })
}

/**
 * Compile a JSX/TSX React swatch into a self-contained runnable HTML page using Sucrase + ESM importmap + Tailwind CSS.
 * Compile and runtime errors are both shown clearly and forwarded via `cloth:swatch-error` for 1-click "Fix in chat".
 */
export function reactPage(title: string, source: string, swatchId: string, storageUrl: string | null): string {
  const bridge = swatchBridgeScript(swatchId, storageUrl)
  let compiled = ''
  let compileError: string | null = null
  try {
    let input = source
    // If the snippet forgot `export default`, expose top-level App/Component automatically.
    if (!/\bexport\s+default\b/.test(input)) {
      if (/\b(?:function|const|let|var|class)\s+App\b/.test(input)) input = `${input}\nexport default App;\n`
      else if (/\b(?:function|const|let|var|class)\s+Component\b/.test(input)) input = `${input}\nexport default Component;\n`
    }
    const res = transform(input, {
      transforms: ['jsx', 'typescript'],
      jsxRuntime: 'automatic',
      production: true
    })
    compiled = rewriteBareImports(res.code)
  } catch (err) {
    compileError = err instanceof Error ? err.message : String(err)
  }

  if (compileError) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${bridge}<style>
body{margin:0;background:#111114;color:#f1f1f4;font:14px/1.6 system-ui,-apple-system,sans-serif;padding:24px}
.box{max-width:680px;margin:24px auto;border:1px solid #5c2630;background:#1d1216;border-radius:12px;padding:18px 20px}
h1{margin:0 0 8px;font-size:15px;color:#ff8ea0}pre{margin:0;white-space:pre-wrap;font:12.5px/1.55 ui-monospace,monospace;color:#f5c2ca}
</style></head><body><div class="box"><h1>React swatch failed to compile</h1><pre>${escapeHtml(compileError)}</pre></div>
<script>window.__clothReportError&&window.__clothReportError(${safeScriptJson(`JSX/TSX compile error: ${compileError}`)});</script></body></html>`
  }

  // Load compiled user module via blob URL so syntax errors, top-level imports, and stack traces stay clean and isolated.
  const moduleSrc = safeScriptJson(compiled)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
${bridge}
<script src="https://cdn.tailwindcss.com"></script>
<script type="importmap">${safeScriptJson(IMPORT_MAP)}</script>
<style>html,body,#root{height:100%;margin:0}body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}</style>
</head><body><div id="root"></div>
<script type="module">
import React from 'react';
import { createRoot } from 'react-dom/client';

class ClothErrorBoundary extends React.Component {
  constructor(props){ super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error){ return { error }; }
  componentDidCatch(error){
    window.__clothReportError && window.__clothReportError(error?.message || String(error), error?.stack);
  }
  render(){
    if(this.state.error){
      return React.createElement('div', { style: { margin: '24px auto', maxWidth: '640px', padding: '18px 20px', borderRadius: '12px', border: '1px solid #5c2630', background: '#1d1216', color: '#f5c2ca', fontFamily: 'system-ui, sans-serif' } },
        React.createElement('div', { style: { fontWeight: 600, marginBottom: '6px', color: '#ff8ea0' } }, 'Component render error'),
        React.createElement('pre', { style: { margin: 0, whiteSpace: 'pre-wrap', fontSize: '12.5px', fontFamily: 'ui-monospace, monospace' } }, this.state.error?.message || String(this.state.error))
      );
    }
    return this.props.children;
  }
}

const blobUrl = URL.createObjectURL(new Blob([${moduleSrc}], { type: 'text/javascript' }));
try {
  const mod = await import(blobUrl);
  const Comp = mod.default || mod.App || mod.Component || Object.values(mod).find((v) => typeof v === 'function');
  if (!Comp) throw new Error('React swatch must export a default component (e.g. export default function App() { ... }).');
  createRoot(document.getElementById('root')).render(
    React.createElement(ClothErrorBoundary, null, React.createElement(Comp))
  );
} catch (err) {
  window.__clothReportError && window.__clothReportError(err?.message || String(err), err?.stack);
  const root = document.getElementById('root');
  if (root) {
    const pre = document.createElement('pre');
    pre.style.cssText = 'margin:24px auto;max-width:680px;padding:18px 20px;border-radius:12px;border:1px solid #5c2630;background:#1d1216;color:#f5c2ca;white-space:pre-wrap;font:12.5px/1.55 ui-monospace,monospace';
    pre.textContent = 'React swatch error: ' + (err?.message || String(err));
    root.appendChild(pre);
  }
} finally {
  URL.revokeObjectURL(blobUrl);
}
</script></body></html>`
}

/** Render a Mermaid diagram swatch with pan/zoom controls, dark/light theme matching, SVG download, and error reporting. */
export function mermaidPage(title: string, diagram: string, swatchId: string, storageUrl: string | null): string {
  const bridge = swatchBridgeScript(swatchId, storageUrl)
  const sourceJson = safeScriptJson(diagram.trim())
  const fileBase = safeScriptJson(title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'diagram')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
${bridge}
<style>
:root{color-scheme:light dark;--bg:#fbfbfc;--panel:#ffffff;--fg:#17171a;--muted:#5b5b66;--line:#e3e3e8}
@media (prefers-color-scheme:dark){:root{--bg:#0f0f12;--panel:#16161a;--fg:#f1f1f4;--muted:#a1a1aa;--line:#2a2a32}}
*{box-sizing:border-box}html,body{height:100%;margin:0;background:var(--bg);color:var(--fg);font:13px/1.4 system-ui,-apple-system,sans-serif}
body{display:flex;flex-direction:column}
.bar{display:flex;align-items:center;gap:6px;padding:8px 12px;border-bottom:1px solid var(--line);background:var(--panel);flex-shrink:0}
.bar .sp{flex:1}
button{height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--line);background:transparent;color:var(--fg);font:12px system-ui,sans-serif;cursor:pointer}
button:hover{background:rgba(128,128,140,.12)}
.stage{flex:1;min-height:0;overflow:auto;display:grid;place-items:center;padding:24px}
#out{transform-origin:center center;transition:transform 120ms ease}
#out svg{max-width:none;height:auto;display:block}
.err{max-width:640px;padding:16px 18px;border-radius:10px;border:1px solid #5c2630;background:#1d1216;color:#f5c2ca;white-space:pre-wrap;font:12.5px/1.55 ui-monospace,monospace}
</style></head><body>
<div class="bar">
  <button id="zout" type="button" title="Zoom out">−</button>
  <span id="zpct" style="min-width:40px;text-align:center;color:var(--muted)">100%</span>
  <button id="zin" type="button" title="Zoom in">+</button>
  <button id="zfit" type="button">Reset</button>
  <span class="sp"></span>
  <button id="dl" type="button">Download SVG</button>
</div>
<div class="stage"><div id="out"></div></div>
<script type="module">
import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
mermaid.initialize({ startOnLoad: false, theme: dark ? 'dark' : 'default', securityLevel: 'loose' });
const out = document.getElementById('out');
let scale = 1;
const applyZoom = () => { out.style.transform = 'scale(' + scale + ')'; document.getElementById('zpct').textContent = Math.round(scale * 100) + '%'; };
document.getElementById('zin').onclick = () => { scale = Math.min(3, +(scale + 0.15).toFixed(2)); applyZoom(); };
document.getElementById('zout').onclick = () => { scale = Math.max(0.3, +(scale - 0.15).toFixed(2)); applyZoom(); };
document.getElementById('zfit').onclick = () => { scale = 1; applyZoom(); };
let renderedSvg = '';
document.getElementById('dl').onclick = () => {
  if (!renderedSvg) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([renderedSvg], { type: 'image/svg+xml' }));
  a.download = ${fileBase} + '.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
try {
  const { svg } = await mermaid.render('cloth_mmd_' + Date.now(), ${sourceJson});
  renderedSvg = svg;
  out.innerHTML = svg;
} catch (err) {
  const msg = err?.message || String(err);
  window.__clothReportError && window.__clothReportError('Mermaid syntax error: ' + msg);
  out.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'err';
  div.textContent = 'Mermaid render error:\\n' + msg;
  out.appendChild(div);
}
</script></body></html>`
}

/** Apply targeted find-and-replace patches to an existing swatch's source. */
export function applySwatchPatches(source: string, patches: SwatchPatch[]): string {
  if (!patches.length) throw new Error('Provide at least one patch ({ old, new }) or pass full content')
  let next = source
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i]
    if (!p || typeof p.old !== 'string' || !p.old.length) throw new Error(`Patch ${i + 1}: "old" must be a non-empty string`)
    if (typeof p.new !== 'string') throw new Error(`Patch ${i + 1}: "new" must be a string`)
    const first = next.indexOf(p.old)
    if (first === -1) throw new Error(`Patch ${i + 1}: target text not found in current swatch content`)
    const second = next.indexOf(p.old, first + p.old.length)
    if (second !== -1) throw new Error(`Patch ${i + 1}: target text matches multiple places — include a bit more surrounding context`)
    next = next.slice(0, first) + p.new + next.slice(first + p.old.length)
  }
  return next
}
