=== shell
```html
<canvas id="c" tabindex="0"></canvas>
<div id="menu"><h1>Your place</h1><button id="go" disabled>Building the world</button><p>W A S D walk, mouse or drag to look, Shift run, Space jump, F flashlight, M mute, Esc pause</p></div>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#111;color:#eee;font:16px system-ui;user-select:none}
#c{position:fixed;inset:0;width:100%;height:100%;touch-action:none;outline:0}#menu{position:fixed;left:5vw;bottom:5vh;text-shadow:0 1px 8px #000}[hidden]{display:none!important}
button{min-height:48px;padding:0 24px;font:inherit}</style>
```
=== base
```js
const $ = (i) => document.getElementById(i), Q = new URLSearchParams(location.search), preview = Q.has('preview'), SEED = +(Q.get('seed') || 90417) | 0;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t, ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x, y, z = 0) => { let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul((z + SEED) | 0, 0x9e3779b1); h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const DIRS = Array.from({ length: 64 }, (_, i) => [Math.cos(i * 0.0981748), Math.sin(i * 0.0981748)]);
const noise = (x, z, k = 0) => { const i = Math.floor(x), j = Math.floor(z), a = x - i, b = z - j, u = a * a * a * (a * (a * 6 - 15) + 10), v = b * b * b * (b * (b * 6 - 15) + 10), g = (p, q) => { const d = DIRS[(hash(i + p, j + q, k) * 64) | 0]; return d[0] * (a - p) + d[1] * (b - q); }; return mix(mix(g(0, 0), g(1, 0), u), mix(g(0, 1), g(1, 1), u), v) * 1.5; };
const fbm = (x, z, n, k = 0) => { let s = 0, a = 0.5; for (let i = 0; i < n; i++) { s += a * noise(x, z, k + i); x = x * 2.03 + 17.1; z = z * 2.03 - 9.7; a *= 0.5; } return s; };
const memo = (make, most = 4000) => { const m = new Map(); return (i, j) => { const k = i + ',' + j; let v = m.get(k); if (v === undefined) { if (m.size > most) m.clear(); m.set(k, v = make(i, j)); } return v; }; };
```
=== plumbing
```js
const cv = $('c'), gl = cv.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' }), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const stop = (m) => { $('go').textContent = m; throw new Error(m); };
if (!gl || !gl.getExtension('EXT_color_buffer_float')) stop('This page needs WebGL 2 with float textures');
const HDR = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DShadow;
`, FSQ = HDR + 'out vec2 v;void main(){v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(v*2.-1.,0,1);}';
const prog = (vs, fs) => {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) stop('A shader failed to build');
  const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u };
};
const tex = (w, h, int, fmt, type, data, filt, edge, mip) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, int, w, h, 0, fmt, type, data); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filt], [gl.TEXTURE_MAG_FILTER, filt], [gl.TEXTURE_WRAP_S, edge], [gl.TEXTURE_WRAP_T, edge]]) gl.texParameteri(gl.TEXTURE_2D, k, x); return t; };
const fbo = (t, at = gl.COLOR_ATTACHMENT0) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0); return f; };
const bind = (p, name, unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.u[name], unit); };
const blank = gl.createVertexArray(), full = () => { gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3); };
const mesh = (data, sizes, index) => { const vao = gl.createVertexArray(), vb = gl.createBuffer(), step = sizes.reduce((a, b) => a + b) * 4; gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); let o = 0; sizes.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, step, o); o += n * 4; }); let ib = null; if (index) { ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(index), gl.STATIC_DRAW); } gl.bindVertexArray(null); return { vao, vb, ib, n: index ? index.length : data.length * 4 / step, free: () => { gl.deleteVertexArray(vao); gl.deleteBuffer(vb); if (ib) gl.deleteBuffer(ib); } }; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((q) => q / l); };
const lens = (r, u, f, tx, ty, n, far) => new Float32Array([r[0] / tx, u[0] / ty, f[0] * (far + n) / (far - n), f[0], r[1] / tx, u[1] / ty, f[1] * (far + n) / (far - n), f[1], r[2] / tx, u[2] / ty, f[2] * (far + n) / (far - n), f[2], 0, 0, -2 * far * n / (far - n), 0]);
const pNoise = prog(FSQ, HDR + `in vec2 v;out vec4 o;float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 u,float P,float s){vec2 p=u*P,i=floor(p),f=p-i;f=f*f*(3.-2.*f);return mix(mix(h2(mod(i,P)+s),h2(mod(i+vec2(1,0),P)+s),f.x),mix(h2(mod(i+vec2(0,1),P)+s),h2(mod(i+1.,P)+s),f.x),f.y);}
float fb(float P,float s){float a=0.,k=.5;for(int i=0;i<6;i++){a+=k*vn(v,P,s+float(i)*19.);P*=2.;k*=.5;}return a;}void main(){o=vec4(fb(4.,1.),fb(8.,151.),fb(16.,307.),fb(64.,461.));}`);
const tNoise = tex(512, 512, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR, gl.REPEAT, true); fbo(tNoise); gl.viewport(0, 0, 512, 512); gl.useProgram(pNoise.p); full(); gl.bindTexture(gl.TEXTURE_2D, tNoise); gl.generateMipmap(gl.TEXTURE_2D);
const aniso = gl.getExtension('EXT_texture_filter_anisotropic'); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
```
=== sky
```js
const daylight = (hour) => {
  const a = (hour - 6) / 12 * Math.PI, el = Math.sin(a), day = clamp(el * 3 + 0.1), warm = Math.exp(-((el * 4) ** 2)), up = ease(-0.05, 0.09, el), night = up < 0.02, m = (p, q, t) => p.map((c, i) => mix(c, q[i], t));
  const sun = unit(night ? [0.5, 0.75, 0.35] : [Math.cos(a) * 0.8, Math.max(el, 0.045), 0.45]), color = night ? [0.10, 0.14, 0.23] : m([3.1, 2.8, 2.35], [2.6, 1.05, 0.38], warm).map((c) => c * up);
  return { sun, color, zenith: m([0.009, 0.015, 0.036], [0.09, 0.21, 0.5], day), haze: m([0.022, 0.03, 0.052], [0.5, 0.6, 0.7], day).map((c, i) => c + warm * up * [0.5, 0.16, 0.02][i]) };
};
const SKY = `uniform vec3 uSun,uSunC,uZen,uHaze,uCam;uniform vec4 uAir;uniform float uTime;uniform sampler2D uNoise;
vec3 haze(vec3 d){float s=max(dot(d,uSun),0.);return uHaze+uSunC*(.05*pow(s,6.)+.10*pow(s,60.));}
vec3 sky(vec3 d,bool all){float up=max(d.y,0.);vec3 c=mix(haze(d),uZen,pow(up,.5));if(!all)return c;
 if(d.y>.015){vec2 q=(uCam.xz*.0004+d.xz/(d.y+.10))*.05+uTime*.00006;float n=texture(uNoise,q).r*.65+texture(uNoise,q*3.1).g*.35,k=smoothstep(.62-uAir.w*.34,.80-uAir.w*.25,n)*smoothstep(.015,.22,d.y);c=mix(c,uHaze*.8+uSunC*.16*(1.2-n),k*.85);
  vec2 g=d.xz/(d.y+.4)*190.;float h=fract(sin(dot(floor(g),vec2(127.1,311.7)))*43758.5);c+=step(.9965,h)*smoothstep(.45,.1,length(fract(g)-.5))*.5*smoothstep(.05,.0,uZen.b)*(1.-k);}
 return c+uSunC*8.*smoothstep(.99985,.99995,dot(d,uSun));}
vec3 air(vec3 col,vec3 r,float d){float k=uAir.x*exp(-max(uCam.y-uAir.z,0.)*uAir.y),t=r.y/d*uAir.y,f=k*(abs(t*d)<.001?d:(1.-exp(-t*d))/t);return mix(haze(r/d),col,exp(-max(f,0.)));}
vec3 ambient(vec3 n){return mix(uHaze*vec3(.20,.18,.15),uZen*.75+uHaze*.38,n.y*.5+.5);}
`;
const light = (u, s, c, fog, t) => { gl.uniform3fv(u.uSun, s.sun); gl.uniform3fv(u.uSunC, s.color); gl.uniform3fv(u.uZen, s.zenith); gl.uniform3fv(u.uHaze, s.haze); gl.uniform3fv(u.uCam, c); gl.uniform4fv(u.uAir, fog); gl.uniform1f(u.uTime, t); };
const pSky = prog(HDR + 'uniform vec3 uR,uU,uF;out vec3 vD;void main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;vD=uF+uR*v.x+uU*v.y;gl_Position=vec4(v,1,1);}', HDR + SKY + 'in vec3 vD;out vec4 o;void main(){o=vec4(sky(normalize(vD),true),1);}');
```
=== look
```js
const BLUR = HDR + 'in vec2 v;uniform sampler2D uT;uniform vec2 uD;uniform float uCut;out vec4 o;void main(){vec3 s=vec3(0);float w=0.;for(int i=-6;i<=6;i++){float k=exp(-float(i*i)/14.);vec3 c=min(texture(uT,v+uD*float(i)).rgb,vec3(12));if(uCut>0.)c*=smoothstep(uCut,uCut*2.5,max(c.r,c.g));s+=c*k;w+=k;}o=vec4(s/w,1);}';
const POST = HDR + `in vec2 v;uniform sampler2D uT,uB1,uB2;uniform float uTime,uExp;out vec4 o;float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 get(vec2 u){vec3 x=(texture(uT,u).rgb+texture(uB1,u).rgb*.08+texture(uB2,u).rgb*.10)*uExp;x=pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.),vec3(1./2.2));return mix(x,x*x*(3.-2.*x),.25);}
void main(){vec2 c=v-.5;float r=dot(c,c);vec2 a=c*r*.005;vec3 k=vec3(get(v+a).r,get(v).g,get(v-a).b)+(h(gl_FragCoord.xy+fract(uTime)*113.)-.5)*.026;o=vec4(k*(1.-.45*r),1);}`;
const pBlur = prog(FSQ, BLUR), pPost = prog(FSQ, POST), samples = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] || 0); let RT = null, scale = Math.min(devicePixelRatio || 1, 1.5);
const resize = () => {
  const w = Math.max(2, cv.clientWidth * scale | 0), h = Math.max(2, cv.clientHeight * scale | 0); if (RT && RT.w === w && RT.h === h) return;
  if (RT) { RT.all.forEach((q) => { gl.deleteTexture(q.t); gl.deleteFramebuffer(q.f); }); RT.rb.forEach((r) => gl.deleteRenderbuffer(r)); gl.deleteFramebuffer(RT.ms); }
  cv.width = w; cv.height = h; const ms = gl.createFramebuffer(), rb = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map((fmt, i) => { const r = gl.createRenderbuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r); return r; });
  const all = [1, 4, 4, 16, 16].map((d) => { const a = Math.max(1, w / d | 0), b = Math.max(1, h / d | 0), t = tex(a, b, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR, gl.CLAMP_TO_EDGE); return { t, f: fbo(t), w: a, h: b }; }); RT = { w, h, ms, rb, all };
};
const blur = (a, b, dx, dy, cut) => { gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h); gl.useProgram(pBlur.p); bind(pBlur, 'uT', 0, a.t); gl.uniform2f(pBlur.u.uD, dx / b.w, dy / b.h); gl.uniform1f(pBlur.u.uCut, cut); full(); };
const develop = (exposure, t) => {
  const [full0, a0, a1, b0, b1] = RT.all; gl.bindFramebuffer(gl.READ_FRAMEBUFFER, RT.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, full0.f); gl.blitFramebuffer(0, 0, RT.w, RT.h, 0, 0, RT.w, RT.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.disable(gl.DEPTH_TEST);
  blur(full0, a0, 1, 0, 1.4); blur(a0, a1, 0, 1, 0); blur(a1, b0, 1, 0, 0); blur(b0, b1, 0, 1, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, RT.w, RT.h); gl.useProgram(pPost.p); bind(pPost, 'uT', 0, full0.t); bind(pPost, 'uB1', 1, a1.t); bind(pPost, 'uB2', 2, b1.t); gl.uniform1f(pPost.u.uTime, calm ? 0 : t % 60); gl.uniform1f(pPost.u.uExp, exposure); full();
};
```
=== player
```js
let playing = false, ready = false, muted = false, drag = null, ac, out, wind, noiseBuf, stepNo = 0; const key = {};
const vol = () => ac && out.gain.setTargetAtTime(playing && !muted ? 0.8 : 0, ac.currentTime, 0.15);
const burst = (f, g, t) => { if (!ac) return; const s = ac.createBufferSource(), a = ac.createGain(), lp = ac.createBiquadFilter(), n = ac.currentTime; s.buffer = noiseBuf; lp.frequency.value = f; a.gain.setValueAtTime(0, n); a.gain.linearRampToValueAtTime(g, n + 0.012); a.gain.exponentialRampToValueAtTime(0.0005, n + t); s.connect(lp).connect(a).connect(out); s.start(n, Math.random()); s.stop(n + t); };
const sound = () => {
  if (!ac) { ac = new AudioContext(); out = ac.createGain(); out.gain.value = 0; out.connect(ac.destination); noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); noiseBuf.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
    const s = ac.createBufferSource(), lp = ac.createBiquadFilter(), sway = ac.createOscillator(), deep = ac.createGain(); wind = ac.createGain(); wind.gain.value = 0.05; s.buffer = noiseBuf; s.loop = true; lp.frequency.value = 320; sway.frequency.value = 0.09; deep.gain.value = 160; sway.connect(deep).connect(lp.frequency); sway.start(); s.connect(lp).connect(wind).connect(out); s.start(); }
  ac.resume(); vol();
};
const start = () => { if (!ready) return; playing = true; $('menu').hidden = true; cv.focus(); sound(); try { cv.requestPointerLock()?.catch?.(() => {}); } catch (e) { drag = null; } };
const pause = () => { playing = false; for (const k in key) key[k] = 0; $('menu').hidden = false; $('go').textContent = 'Keep walking'; if (document.pointerLockElement) document.exitPointerLock(); vol(); };
$('go').onclick = start; document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && playing) pause(); });
addEventListener('keydown', (e) => { if (!playing) return; if (e.code === 'Space') e.preventDefault(); if (e.repeat) return; key[e.code] = 1; if (e.code === 'KeyF') me.torch = 1 - me.torch; if (e.code === 'KeyM') { muted = !muted; vol(); } if (e.code === 'Escape') pause(); });
addEventListener('keyup', (e) => { key[e.code] = 0; }); addEventListener('blur', () => { for (const k in key) key[k] = 0; });
const turn = (x, y, k) => { me.yaw += x * k; me.pitch = clamp(me.pitch - y * k, -1.5, 1.5); };
document.addEventListener('mousemove', (e) => { if (playing && document.pointerLockElement) turn(e.movementX, e.movementY, 0.0021); });
cv.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); }); cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('pointermove', (e) => { if (playing && drag && !document.pointerLockElement) { turn(e.clientX - drag[0], e.clientY - drag[1], 0.0045); drag = [e.clientX, e.clientY]; } });
const steer = (dt) => {
  let f = (key.KeyW || key.ArrowUp ? 1 : 0) - (key.KeyS || key.ArrowDown ? 1 : 0), s = (key.KeyD ? 1 : 0) - (key.KeyA ? 1 : 0); const l = Math.hypot(f, s) || 1, run = key.ShiftLeft || key.ShiftRight, sp = (run ? RUN : WALK) / l, sy = Math.sin(me.yaw), cy = Math.cos(me.yaw), k = 1 - Math.exp(-dt * 9);
  me.yaw += ((key.ArrowRight ? 1 : 0) - (key.ArrowLeft ? 1 : 0)) * dt * 1.9; me.vx += ((sy * f + cy * s) * sp - me.vx) * k; me.vz += ((-cy * f + sy * s) * sp - me.vz) * k;
};
const strides = (dt, v) => { me.bob += v * dt * 1.35 * Math.PI / 1.3; me.sway = calm ? 0 : Math.min(1, v / 2); const n = Math.floor(me.bob / Math.PI); if (n !== stepNo) { stepNo = n; if (v > 0.4 && me.ground) burst(me.wet ? 1500 : 420, me.wet ? 0.3 : 0.2, me.wet ? 0.45 : 0.15); } };
const eyes = () => { const sy = Math.sin(me.yaw), cy = Math.cos(me.yaw), sp = Math.sin(me.pitch), cp = Math.cos(me.pitch), tn = 0.71; return { cam: [me.x, me.y + 1.65 + Math.sin(me.bob * 2) * 0.022 * me.sway, me.z], right: [cy, 0, sy], up: [-sy * sp, cp, cy * sp], fwd: [sy * cp, sp, -cy * cp], tan: [tn * RT.w / RT.h, tn] }; };
```
=== loop
```js
let last = 0, slow = 0;
const frame = (ms) => {
  requestAnimationFrame(frame); const t = ms / 1000, raw = t - last, dt = Math.min(0.05, raw); last = t; resize();
  if (!ready) { const left = stream(preview ? 400 : 14); ready = left === 0; $('go').disabled = !ready; $('go').textContent = ready ? 'Start walking' : 'Building the world, ' + left + ' to go'; }
  else { stream(3); if (playing) { slow = Math.max(-60, slow + (raw > 0.026 && raw < 0.5 ? 1 : -1)); if (slow > 90 && scale > 0.7) { scale = Math.max(0.7, scale * 0.82); slow = 0; } } }
  if (playing) update(dt); draw(t);
};
if (preview) $('menu').hidden = true; requestAnimationFrame(frame);
window.clothWalk = { position: () => ({ x: me.x, y: me.y, z: me.z }), turn: (a) => { me.yaw += a; } };
window.walkTest = (seconds = 300) => {
  const was = playing; playing = true; let inside = 0, metres = 0, turns = 0, falls = 0; const from = { ...me };
  for (let s = 0; s < seconds; s++) { key.KeyW = 1; key.ShiftLeft = s % 2; const { x, z } = me; for (let i = 0; i < 60; i++) update(1 / 60); if (stuck()) inside++; if (me.fell) { falls++; me.fell = 0; } const d = Math.hypot(me.x - x, me.z - z); if (d < 30) metres += d; if (d < 0.8) { me.yaw += 1.3 + hash(s, 7); turns++; } }
  key.KeyW = key.ShiftLeft = 0; playing = was; const far = Math.hypot(me.x - from.x, me.z - from.z); return { inside, metres: Math.round(metres), far: Math.round(far), turns, falls, glError: gl.getError() };
};
```
