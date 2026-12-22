import { transform } from 'sucrase'
import type { SwatchPatch } from '@shared/swatches'
import { escapeHtml } from '@shared/text'

const safeScriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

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

function rewriteBareImports(code: string): string {
  const known = new Set(Object.keys(IMPORT_MAP.imports))
  return code.replace(/(from\s+|import\s*\(\s*)(['"])([^'"\s]+)\2/g, (full, prefix: string, quote: string, spec: string) => {
    if (known.has(spec) || spec.startsWith('.') || spec.startsWith('/') || /^https?:|^data:|^blob:/.test(spec)) return full
    const pkg = encodeURI(spec)
    return `${prefix}${quote}https://esm.sh/${pkg}?external=react,react-dom${quote}`
  })
}

export function reactPage(title: string, source: string, swatchId: string, storageUrl: string | null): string {
  const bridge = swatchBridgeScript(swatchId, storageUrl)
  let compiled = ''
  let compileError: string | null = null
  try {
    let input = source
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

export function model3dPage(title: string, modelUrl: string, swatchId: string, storageUrl: string | null, compileError?: string | null): string {
  const bridge = swatchBridgeScript(swatchId, storageUrl)
  const fileBase = safeScriptJson(title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model')
  if (compileError) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${bridge}<style>
body{margin:0;background:#0e0e11;color:#f1f1f4;font:14px/1.6 system-ui,-apple-system,sans-serif;padding:24px}
.box{max-width:680px;margin:24px auto;border:1px solid #5c2630;background:#1d1216;border-radius:12px;padding:18px 20px}
h1{margin:0 0 8px;font-size:15px;color:#ff8ea0}pre{margin:0;white-space:pre-wrap;font:12.5px/1.55 ui-monospace,monospace;color:#f5c2ca}
</style></head><body><div class="box"><h1>3D Sculta script failed to build</h1><pre>${escapeHtml(compileError)}</pre></div>
<script>window.__clothReportError&&window.__clothReportError(${safeScriptJson(`Sculta 3D build error: ${compileError}`)});</script></body></html>`
  }

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
${bridge}
<script type="importmap">{"imports":{"three":"https://esm.sh/three@0.176.0","three/addons/":"https://esm.sh/three@0.176.0/examples/jsm/"}}</script>
<style>
*{box-sizing:border-box}html,body{height:100%;margin:0;overflow:hidden;background:#0b0b0e;color:#f1f1f4;font:12px/1.4 system-ui,-apple-system,sans-serif}
#view{position:fixed;inset:0}
.hud{position:fixed;top:10px;left:10px;right:10px;display:flex;align-items:center;gap:6px;pointer-events:none;z-index:10}
.hud button,.hud a{pointer-events:auto;height:28px;padding:0 10px;border-radius:7px;border:1px solid rgba(255,255,255,.14);background:rgba(20,21,24,.82);backdrop-filter:blur(8px);color:#e4e4ea;font:12px system-ui,sans-serif;text-decoration:none;display:inline-flex;align-items:center;cursor:pointer}
.hud button:hover,.hud a:hover{border-color:rgba(255,255,255,.28);color:#fff}
.hud button.on{border-color:rgba(207,40,69,.6);background:rgba(207,40,69,.22);color:#ffd5dc}
.hud .sp{flex:1}
.hud select{pointer-events:auto;height:28px;padding:0 8px;border-radius:7px;border:1px solid rgba(255,255,255,.14);background:rgba(20,21,24,.9);color:#e4e4ea;font:12px system-ui,sans-serif;cursor:pointer}
.hud .anim{display:none;align-items:center;gap:6px}.hud .anim.show{display:inline-flex}
.hint{position:fixed;bottom:10px;left:12px;color:#8e8e98;font-size:11px;pointer-events:none;background:rgba(11,11,14,.65);padding:4px 8px;border-radius:6px}
.stats{position:fixed;bottom:10px;right:12px;color:#b4b4be;font:11px/1.35 ui-monospace,monospace;pointer-events:none;background:rgba(11,11,14,.72);border:1px solid rgba(255,255,255,.1);padding:4px 8px;border-radius:6px}
</style></head><body>
<div id="view"></div>
<div class="hud">
  <button id="wire" type="button">Wireframe</button>
  <button id="spin" type="button" class="on">Auto-rotate</button>
  <button id="grid" type="button" class="on">Grid</button>
  <button id="light" type="button">Light: Studio</button>
  <button id="reset" type="button">Reset view</button>
  <span class="anim" id="animBar"><select id="clipSel" aria-label="Animation clip"></select><button id="play" type="button" class="on">Pause</button></span>
  <span class="sp"></span>
  <a id="dl" href="${escapeHtml(modelUrl)}" download>Download .glb</a>
</div>
<div class="hint">Drag to orbit · Scroll to zoom · Right-drag to pan</div>
<div class="stats" id="stats">Loading…</div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

document.getElementById('dl').setAttribute('download', ${fileBase} + '.glb');
const container = document.getElementById('view');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0b0e);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.001, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 1.6;

const hemi = new THREE.HemisphereLight(0xf4f6ff, 0x22222c, 1.35);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(5, 8, 6);
scene.add(key);
const rim = new THREE.DirectionalLight(0x8bb8ff, 1.0);
rim.position.set(-6, 3, -5);
scene.add(rim);

const lightPresets = [
  { name: 'Studio', bg: 0x0b0b0e, hemiSky: 0xf4f6ff, hemiGnd: 0x22222c, hemiInt: 1.35, keyCol: 0xffffff, keyInt: 2.2, rimCol: 0x8bb8ff, rimInt: 1.0, exp: 1.15 },
  { name: 'Outdoor', bg: 0x1e2c3a, hemiSky: 0xcfe8ff, hemiGnd: 0x5c5342, hemiInt: 1.65, keyCol: 0xfff1d6, keyInt: 2.8, rimCol: 0x99ccff, rimInt: 0.7, exp: 1.05 },
  { name: 'Dark', bg: 0x050508, hemiSky: 0x6c7ca8, hemiGnd: 0x0e0e14, hemiInt: 0.65, keyCol: 0xffd8b0, keyInt: 1.5, rimCol: 0x5588ff, rimInt: 1.35, exp: 1.0 }
];
let lightIdx = 0;
function applyLightPreset(i) {
  const p = lightPresets[i];
  scene.background.setHex(p.bg);
  hemi.color.setHex(p.hemiSky);
  hemi.groundColor.setHex(p.hemiGnd);
  hemi.intensity = p.hemiInt;
  key.color.setHex(p.keyCol);
  key.intensity = p.keyInt;
  rim.color.setHex(p.rimCol);
  rim.intensity = p.rimInt;
  renderer.toneMappingExposure = p.exp;
  document.getElementById('light').textContent = 'Light: ' + p.name;
}

const grid = new THREE.GridHelper(10, 20, 0x36363c, 0x1e1e22);
scene.add(grid);

let modelRoot = null;
let mixer = null;
let activeAction = null;
let animPlaying = true;
let clips = [];
const clock = new THREE.Clock();
let defaultCam = new THREE.Vector3(3, 2.2, 3);
let defaultTarget = new THREE.Vector3(0, 0, 0);

function updateStats(obj, animCount) {
  let tris = 0, meshes = 0;
  obj.traverse((n) => {
    if (!n.isMesh || !n.geometry) return;
    meshes++;
    const g = n.geometry;
    tris += g.index ? Math.floor(g.index.count / 3) : Math.floor((g.attributes.position?.count || 0) / 3);
  });
  const sz = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  const dim = sz.x.toFixed(2) + '×' + sz.y.toFixed(2) + '×' + sz.z.toFixed(2) + 'm';
  const clipTxt = animCount ? ' · ' + animCount + ' clip' + (animCount === 1 ? '' : 's') : '';
  document.getElementById('stats').textContent = tris.toLocaleString() + ' tris · ' + meshes + ' mesh' + (meshes === 1 ? '' : 'es') + ' · ' + dim + clipTxt;
}

function frameObject(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  obj.position.sub(center);
  obj.position.y += size.y / 2;
  const maxDim = Math.max(size.x, size.y, size.z, 0.01);
  grid.scale.setScalar(Math.max(maxDim * 0.35, 0.05));
  const dist = maxDim * 1.9;
  defaultTarget.set(0, size.y / 2, 0);
  defaultCam.set(dist * 0.85, size.y * 0.7 + dist * 0.55, dist * 0.95);
  camera.near = Math.max(maxDim * 0.001, 0.0001);
  camera.far = Math.max(maxDim * 80, 100);
  camera.updateProjectionMatrix();
  camera.position.copy(defaultCam);
  controls.target.copy(defaultTarget);
  controls.update();
}

function playClip(idx) {
  if (!mixer || !clips[idx]) return;
  if (activeAction) activeAction.stop();
  activeAction = mixer.clipAction(clips[idx]);
  activeAction.reset().play();
  activeAction.paused = !animPlaying;
}

const loader = new GLTFLoader();
loader.load(${safeScriptJson(modelUrl)}, (gltf) => {
  modelRoot = gltf.scene;
  scene.add(modelRoot);
  frameObject(modelRoot);
  clips = gltf.animations || [];
  updateStats(modelRoot, clips.length);
  if (clips.length > 0) {
    mixer = new THREE.AnimationMixer(modelRoot);
    const sel = document.getElementById('clipSel');
    clips.forEach((c, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = c.name || ('Clip ' + (i + 1));
      sel.appendChild(opt);
    });
    sel.onchange = () => playClip(Number(sel.value));
    document.getElementById('animBar').classList.add('show');
    playClip(0);
  }
}, undefined, (err) => {
  document.getElementById('stats').textContent = 'Load failed';
  window.__clothReportError && window.__clothReportError('Failed to load 3D model: ' + (err?.message || String(err)));
});

let wireframe = false;
document.getElementById('wire').onclick = (e) => {
  wireframe = !wireframe;
  e.currentTarget.classList.toggle('on', wireframe);
  modelRoot && modelRoot.traverse((n) => { if (n.isMesh && n.material) { const mats = Array.isArray(n.material) ? n.material : [n.material]; mats.forEach((m) => { m.wireframe = wireframe; }); } });
};
document.getElementById('spin').onclick = (e) => {
  controls.autoRotate = !controls.autoRotate;
  e.currentTarget.classList.toggle('on', controls.autoRotate);
};
document.getElementById('grid').onclick = (e) => {
  grid.visible = !grid.visible;
  e.currentTarget.classList.toggle('on', grid.visible);
};
document.getElementById('light').onclick = () => {
  lightIdx = (lightIdx + 1) % lightPresets.length;
  applyLightPreset(lightIdx);
};
document.getElementById('play').onclick = (e) => {
  animPlaying = !animPlaying;
  e.currentTarget.textContent = animPlaying ? 'Pause' : 'Play';
  e.currentTarget.classList.toggle('on', animPlaying);
  if (activeAction) activeAction.paused = !animPlaying;
};
document.getElementById('reset').onclick = () => {
  camera.position.copy(defaultCam);
  controls.target.copy(defaultTarget);
  controls.update();
};
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
function loop() {
  requestAnimationFrame(loop);
  const dt = clock.getDelta();
  if (mixer && animPlaying) mixer.update(dt);
  controls.update();
  renderer.render(scene, camera);
}
loop();
</script></body></html>`
}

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
