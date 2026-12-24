# Freeform worlds: caves, floating islands and anything curved

A complete page for shapes that a floor plan or a height map cannot make: caves, tunnels, overhangs, arches, floating islands, asteroids, burrows, the inside of something alive. It never ends in any direction the graph below grows.

The `js` blocks join, in order, into one working page. Get it running unmodified, then change `WORLDS`, the shapes in `field`, the lights and the colors.

## 1. References and design

- Caves are lit by almost nothing. Realism comes from **how light dies**: a small bright pool, wet highlights, then black. Give each stretch one color of light and leave gaps between lights.
- Floating places are the opposite: strong sun, deep blue shade under every ledge, and air you can see through to far islands.
- Vary the size of spaces on purpose: squeeze, then a hall. A big room is only big after a narrow one.
- Natural walls are rough at three sizes. Built or living shapes are smooth with a clear rhythm (ribs, rings, steps).

## 2. Page shell

{{shell}}

{{base}}

## 3. The world as one field

**`field(x, y, z)` answers one question: how far into open air is this point?** Above zero is air, below zero is solid, in rough meters. The mesh, the collisions, the light and the tests all ask the same function.

1. **A graph first, shapes second.** One node per cell, always joined to one of two neighbors, plus some extra links for loops. Following those links from any node always meets the others, so nothing is cut off, however far the world goes.
2. **Caves** are air around the graph. **Islands** are the same graph the other way round: rock around it, with the path on top. New kinds of place are usually another sign or cross-section on the same graph.
3. **Floors stay flat enough by rule.** Each link stays level until it has left the hall, then rises along an eased curve, and noise fades out near the floor. A link that climbs inside the hall leaves a ledge nobody can step over. Rough walls are free; a rough floor makes players stumble.
4. **Join shapes softly** with `smax`, or every meeting of two tunnels shows a hard seam.

| `WORLDS` setting | Does | Try |
|---|---|---|
| `cell`, `rise` | Distance between nodes, and the most they differ in height | 34 and 3.6; keep `rise` under an eighth of `cell` or links become walls |
| `room`, `tall` | Smallest and largest hall radius, height share | `[4, 10]`, 0.8 |
| `tube` | Smallest and largest tunnel radius | `[1.5, 3]` |
| `loops` | Extra links | 0.3; 0 is a maze without loops |
| `rough` | Depth of wall noise, meters | 0.3 built, 1.4 natural |
| `glow` | Share of nodes and tunnels with a light | 0.7 |

- **A bend in the rules:** ribs are `+ 0.25 * Math.sin(length along the link * 3)` on the tube radius. Square tunnels use `Math.max(|x|, |y|)` in place of the length. Stairs round the floor height to steps.
- **A planet or asteroid** is `radius - length(p)` plus noise. Gravity then points along the field instead of down: use its gradient as "up" in `update`.

```js
const WORLDS = {
  caves: { air: 1, cell: 34, rise: 3.6, room: [4.5, 9.5], tall: 0.85, tube: [1.55, 3.1], loops: 0.3, rough: 1.35, glow: 0.75, hour: 12, fog: 0.028, cloud: 0, exposure: 1.25, rock: [0.2, 0.175, 0.15], top: [0.15, 0.125, 0.1], view: 4 },
  islands: { air: 0, cell: 46, rise: 5, room: [6, 12.5], tall: 1, tube: [1.4, 2.1], loops: 0.3, rough: 1.5, glow: 0.3, hour: 16.4, fog: 0.004, cloud: 0.7, exposure: 0.95, rock: [0.24, 0.2, 0.165], top: [0.1, 0.115, 0.045], view: 7 }
};
const NAME = WORLDS[Q.get('world')] ? Q.get('world') : 'caves', L = { ...WORLDS[NAME] }; for (const k of ['hour', 'fog', 'loops', 'rough', 'glow', 'exposure']) if (Q.get(k)) L[k] = +Q.get(k);
const CELL = L.cell, len = (a, b) => Math.sqrt(a * a + b * b), BITS = Float32Array.from({ length: 32768 }, (_, i) => hash(i, 77) * 2 - 1);
const noise3 = (x, y, z) => {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let a = x - i, b = y - j, c = z - k; a *= a * (3 - 2 * a); b *= b * (3 - 2 * b); c *= c * (3 - 2 * c);
  const p = Math.imul(i, 7919) + Math.imul(j, 104729) + Math.imul(k, 15485863), q = p + 7919, n = 104729, m = 15485863, M = 32767, B = BITS;
  const e = B[p & M] * (1 - a) + B[q & M] * a, f = B[(p + n) & M] * (1 - a) + B[(q + n) & M] * a, g = B[(p + m) & M] * (1 - a) + B[(q + m) & M] * a, h = B[(p + n + m) & M] * (1 - a) + B[(q + n + m) & M] * a; return (e * (1 - b) + f * b) * (1 - c) + (g * (1 - b) + h * b) * c;
};
const smax = (a, b, k) => { const h = clamp(0.5 + 0.5 * (a - b) / k); return mix(b, a, h) + k * h * (1 - h); };
const node = memo((i, j) => { const r = mix(...L.room, hash(i, j, 3) ** 1.4); return { i, j, x: (i + 0.5 + (hash(i, j, 1) - 0.5) * 0.26) * CELL, z: (j + 0.5 + (hash(i, j, 2) - 0.5) * 0.26) * CELL, y: (hash(i, j, 4) - 0.5) * L.rise * 0.5 + noise(i / 7, j / 7, 6) * L.rise * 2, r, h: Math.max(2.9, r * L.tall * (0.7 + 0.6 * hash(i, j, 5))) }; });
const linked = (i, j, v) => (hash(i, j, 20) < 0.5) === !v || hash(i, j, 21 + v) < L.loops;
const link = memo((i, j) => [0, 1].filter((v) => linked(i, j, v)).map((v) => { const a = node(i, j), b = v ? node(i, j + 1) : node(i + 1, j), l = Math.hypot(b.x - a.x, b.z - a.z); return { a, b, l, dx: (b.x - a.x) / l, dz: (b.z - a.z) / l, r: mix(...L.tube, hash(i, j, 23 + v)), s: Math.min(a.r * 1.08 + 0.4, l * 0.4) / l, e: 1 - Math.min(b.r * 1.08 + 0.4, l * 0.4) / l, bow: (hash(i, j, 25 + v) - 0.5) * 9, v }; }));
const around = (x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL), nodes = [], links = []; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { nodes.push(node(i + a, j + b)); links.push(...link(i + a, j + b)); } return { nodes, links }; };
const nearCell = memo((i, j) => around((i + 0.5) * CELL, (j + 0.5) * CELL)); let ni = 1e9, nj = 0, near0 = null; const nearby = (i, j) => { if (i !== ni || j !== nj) { ni = i; nj = j; near0 = nearCell(i, j); } return near0; };
const onLink = (k, x, z, reach = 1e9) => { const px = x - k.a.x, pz = z - k.a.z, u = px * k.dx + pz * k.dz, off = pz * k.dx - px * k.dz; if (u < -reach || u > k.l + reach || off > reach + 5 || off < -reach - 5) return null; const t = clamp(u / k.l), w = Math.sin(Math.PI * t); return { t, d: len(off - k.bow * w * w, u - t * k.l), y: mix(k.a.y, k.b.y, ease(k.s, k.e, t)) }; };
const field = (x, y, z, near = nearby(Math.floor(x / CELL), Math.floor(z / CELL))) => {
  let d = -99;
  if (L.air) {
    let floor = -99; const shape = (side, up, f) => { d = smax(d, side, 1.1); floor = Math.max(floor, Math.min(up, side + 0.9)); };
    for (const n of near.nodes) { const h = len(x - n.x, z - n.z); if (h < n.r + 4) { const up = y - n.y, v = Math.max(up - 1.2, 0) / (n.h - 1.2); shape((1 - len(h / n.r, v)) * Math.min(n.r, n.h), up); } }
    for (const k of near.links) { const q = onLink(k, x, z, k.r + 4); if (q && q.d < k.r + 4) { const up = y - q.y; shape(k.r - len(q.d, Math.max(up - 1.35, 0) * 1.1), up); } }
    if (Math.abs(d) < 3) d += L.rough * (noise3(x / 3.4, y / 3.4, z / 3.4) * 0.8 + noise3(x / 1.1, y / 1.1, z / 1.1) * 0.22) * ease(0.1, 1.9, floor); return Math.min(d, floor + 0.05 * noise(x / 1.5, z / 1.5, 14));
  }
  let top = 99, lid = -99; for (const n of near.nodes) { const h = len(x - n.x, z - n.z), low = n.y - y; if (h < n.r) top = Math.min(top, Math.abs(low)); if (h < n.r + 1.5) lid = Math.max(lid, low); if (h < n.r + 5) d = smax(d, Math.min(low, n.r - h - Math.max(low - 0.8, 0) * 0.62), 0.5); }
  for (const k of near.links) { const q = onLink(k, x, z, k.r + 5); if (!q) continue; const low = q.y - y, thick = 1.1 + 3.4 * Math.abs(q.t - 0.5) ** 1.5 * 2; if (q.d < k.r + 5) { d = Math.max(d, Math.min(low, (k.r - q.d) * 0.9, thick - low)); if (q.d < k.r) top = Math.min(top, Math.abs(low)); if (q.d < k.r + 1.5) lid = Math.max(lid, low); } }
  if (d > -3 && d < 3) d += L.rough * (noise3(x / 4, y / 4, z / 4) * 0.8 + noise3(x / 1.3, y / 1.3, z / 1.3) * 0.25) * ease(0.15, 1.6, top);
  return -Math.min(d, Math.max(lid, d - 3));
};
const uphill = (x, y, z, e = 0.08) => [field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e)];
const lampsIn = memo((i, j) => {
  const out = [], hue = [[1, 0.5, 0.16], [0.16, 0.75, 1], [0.3, 1, 0.5], [0.75, 0.35, 1]][(ease(-0.5, 0.5, noise(i / 3, j / 3, 30)) * 3.99) | 0]; const plant = (x, y, z, a, size) => { for (let q = 0; q < 60; q++) { const u = x + Math.cos(a) * q * 0.25, v = z + Math.sin(a) * q * 0.25; if (L.air ? field(u, y, v) < 0.12 : q * 0.25 > size) { out.push({ x: u - Math.cos(a) * 0.25, y, z: v - Math.sin(a) * 0.25, c: hue, a }); return; } } };
  const n = node(i, j); if (hash(i, j, 31) < L.glow) plant(n.x, n.y + 0.55, n.z, hash(i, j, 32) * 6.283, n.r * 0.6); if (L.air) for (const k of link(i, j)) if (hash(i, j, 33 + k.v) < L.glow * 0.7) { const t = 0.5, q = Math.atan2(k.b.z - k.a.z, k.b.x - k.a.x) + 1.571, x = mix(k.a.x, k.b.x, t) + Math.cos(q) * k.bow, z = mix(k.a.z, k.b.z, t) + Math.sin(q) * k.bow; plant(x, onLink(k, x, z).y + 0.5, z, q + (hash(i, j, 35) < 0.5 ? 0 : Math.PI), 0); }
  return out;
});
```

## 4. WebGL plumbing

{{plumbing}}

## 5. Sky and air

Caves use only the fog from here; the sky is never drawn.

{{sky}}

## 6. Mesh and baked light

- The world is cut into 16 m cubes. Each is sampled every 0.5 m and turned into triangles with **surface nets**: one point per grid box that the surface crosses, placed at the average crossing. It needs no lookup tables and gives rounder shapes than marching cubes.
- **Normals come from the field**, not the triangles, so the surface looks smoother than its mesh.
- **Light is baked per point while the cube is made**, by stepping through the same field: nearby lamps with real shadows, the sun outdoors, and a cheap occlusion (step outward along the normal and see how fast the air opens up). There are no light maps or shadow maps, and walls never leak.
- Making a cube is a `function*`, so it can stop in the middle when its few milliseconds are used up. Empty and solid cubes are skipped after a coarse look, one sample every 4 m.

```js
const SIZE = 16, STEP = 0.5, RES = SIZE / STEP, day = daylight(L.hour), chunks = new Map();
const clear = (x, y, z, dx, dy, dz, far) => { let t = 0.25, open = 1; for (let i = 0; i < 26 && t < far; i++) { const f = field(x + dx * t, y + dy * t, z + dz * t); if (f < 0.02) return 0; open = Math.min(open, f * 7 / t); t += Math.max(0.18, f * 0.8); } return clamp(open); };
const shine = (x, y, z, n, lamps) => {
  const s = [0, 0, 0]; let open = 0; for (const [d, w] of [[0.35, 0.3], [0.9, 0.3], [2, 0.25], [4, 0.15]]) open += w * clamp(field(x + n[0] * d, y + n[1] * d, z + n[2] * d) / d);
  for (const l of lamps) { const d = [l.x - x, l.y - y, l.z - z], r = Math.hypot(...d); if (r > 15) continue; const u = d.map((q) => q / r), c = Math.max(0, dot(u, n) * 0.85 + 0.15); if (!c) continue; const e = c * 8 / (0.35 + r * r) * ease(15, 9, r); const k = e < 0.004 ? 0 : e * (0.12 * open + clear(x + n[0] * 0.12, y + n[1] * 0.12, z + n[2] * 0.12, ...u, r - 0.5)); for (let i = 0; i < 3; i++) s[i] += l.c[i] * k; }
  let sun = 0; if (!L.air) { const c = dot(n, day.sun); if (c > 0) sun = clear(x + n[0] * 0.15, y + n[1] * 0.15, z + n[2] * 0.15, ...day.sun, 45); } return [...s, open, sun];
};
function* build(ci, cj, ck) {
  const x0 = ci * SIZE, y0 = cj * SIZE, z0 = ck * SIZE, half = SIZE / 2; let near = false; for (let q = 0; q < 125 && !near; q++) near = Math.abs(field(x0 + q % 5 * 4, y0 + (q / 5 | 0) % 5 * 4, z0 + (q / 25 | 0) * 4)) < 4.5; if (!near) return null;
  const w = RES + 2, F = new Float32Array(w * w * w), at = (a, b, c) => (c * w + b) * w + a; let any = 0; for (let c = 0; c < w; c++) { for (let b = 0; b < w; b++) for (let a = 0; a < w; a++) { const f = field(x0 + a * STEP, y0 + b * STEP, z0 + c * STEP); F[at(a, b, c)] = f; any |= f > 0 ? 1 : 2; } if (c % 2) yield; } if (any !== 3) return null;
  const lamps = []; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) lamps.push(...lampsIn(Math.floor((x0 + half) / CELL) + a, Math.floor((z0 + half) / CELL) + b)); const P = [], I = [], id = new Int32Array(w * w * w).fill(-1); let work = 0;
  for (let c = 0; c <= RES; c++) for (let b = 0; b <= RES; b++) for (let a = 0; a <= RES; a++) {
    let n = 0, sx = 0, sy = 0, sz = 0; for (let e = 0; e < 12; e++) { const ax = e >> 2, u = e & 1, v = (e >> 1) & 1, p = ax === 0 ? [0, u, v] : ax === 1 ? [u, 0, v] : [u, v, 0], f0 = F[at(a + p[0], b + p[1], c + p[2])], q = [...p]; q[ax] = 1; const f1 = F[at(a + q[0], b + q[1], c + q[2])]; if (f0 > 0 === f1 > 0) continue; const t = f0 / (f0 - f1); sx += p[0] + (q[0] - p[0]) * t; sy += p[1] + (q[1] - p[1]) * t; sz += p[2] + (q[2] - p[2]) * t; n++; }
    if (!n) continue; const x = (a + sx / n) * STEP, y = (b + sy / n) * STEP, z = (c + sz / n) * STEP, m = unit(uphill(x0 + x, y0 + y, z0 + z, 0.16)); id[at(a, b, c)] = P.length / 11; P.push(x, y, z, ...m, ...shine(x0 + x, y0 + y, z0 + z, m, lamps)); if (++work % 24 === 0) yield;
    for (const [ax, u, v] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) { const p = [a, b, c]; if (!p[u] || !p[v] || p[ax] >= RES) continue; const q = [...p]; q[ax]++; const f0 = F[at(...p)] > 0, f1 = F[at(...q)] > 0; if (f0 === f1) continue; const s = (du, dv) => { const r = [...p]; r[u] -= du; r[v] -= dv; return id[at(...r)]; }, [A, B, C, D] = [s(0, 0), s(1, 0), s(1, 1), s(0, 1)]; I.push(...(f0 ? [A, C, B, A, D, C] : [A, B, C, A, C, D])); }
  }
  return I.length ? mesh(P, [3, 3, 3, 2], I) : null;
}
const TALL = 1; let queue = [], doing = null; const wanted = () => { const i = Math.floor(me.x / SIZE), j = Math.floor(me.y / SIZE), k = Math.floor(me.z / SIZE), R = L.view, out = []; for (let c = -R; c <= R; c++) for (let b = -TALL - (L.air ? 0 : 1); b <= TALL; b++) for (let a = -R; a <= R; a++) if (a * a + c * c <= R * R + 1) out.push([a * a + c * c + b * b * 2, i + a, j + b, k + c]); return out.sort((a, b) => a[0] - b[0]); };
let home = ''; const stream = (ms) => {
  const until = performance.now() + ms, here = [me.x, me.y, me.z].map((v) => Math.floor(v / SIZE)).join(); if (here !== home) { home = here; const list = wanted(), keep = new Set(list.map((q) => q.slice(1).join())); for (const [k, m] of chunks) if (!keep.has(k)) { if (m) m.free(); chunks.delete(k); } queue = list.map((q) => q.slice(1)).filter((q) => !chunks.has(q.join())); }
  while (performance.now() < until) { if (!doing) { const q = queue.find((c) => !chunks.has(c.join())); if (!q) { queue = []; break; } doing = { k: q.join(), run: build(...q) }; } const r = doing.run.next(); if (r.done) { chunks.set(doing.k, r.value); doing = null; } } return queue.filter((c) => !chunks.has(c.join())).length;
};
```

## 7. Shaders

- Rock has no texture coordinates, so noise is read from three sides and mixed by direction (triplanar).
- Wet rock sells a cave: a sharp highlight on some patches, none on others.
- Lamps are crystals growing from the wall. Light color stays in the baked light, so rock between two lamps mixes both.

```js
const pRock = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec3 aL;layout(location=3)in vec2 aO;uniform vec3 uOff,uCam;uniform mat4 uVP;out vec3 vR,vN,vP,vL;out vec2 vO;void main(){vR=aP+uOff;vP=vR+uCam;vN=aN;vL=aL;vO=aO;gl_Position=uVP*vec4(vR,1);}',
  HDR + SKY + `in vec3 vR,vN,vP,vL;in vec2 vO;uniform vec3 uFwd;uniform vec4 uTorch;out vec4 o;const bool AIR=${!!L.air};vec4 tri(float s){vec3 w=pow(abs(normalize(vN)),vec3(4));w/=w.x+w.y+w.z;vec3 q=vP/s;return texture(uNoise,q.zy)*w.x+texture(uNoise,q.xz)*w.y+texture(uNoise,q.xy)*w.z;}
void main(){float d=length(vR);vec3 v=vR/d,n=normalize(vN);vec4 a=tri(23.),b=tri(5.3),c=tri(1.7);float hgt=b.g*.6+c.b*.4;vec3 g=vec3(dFdx(hgt),dFdy(hgt),0),px=dFdx(vR),py=dFdy(vR);vec3 bump=(cross(py,n)*g.x+cross(n,px)*g.y)/max(abs(dot(px,cross(py,n))),1e-7);n=normalize(n-bump*.10*smoothstep(26.,3.,d));
 float flat_=smoothstep(.72,.9,vN.y+(b.r-.5)*.25);vec3 k=mix(vec3(${L.rock})*(.5+.9*a.g)*(AIR?1.:.75+.5*step(.5,fract(vP.y*.45+a.r*2.))),vec3(${L.top})*(.55+.9*b.g),flat_)*(.55+.9*c.r);float wet=smoothstep(.5,.66,a.b*.6+b.a*.4)*(AIR?1.:.2);k*=1.-.35*wet;
 vec3 e=vL+(AIR?vec3(.016,.018,.024)*vO.x:ambient(n)*vO.x*(.35+.65*vO.x)+uSunC*vO.y*max(dot(n,uSun),0.)*.95);vec3 col=k*e*(.75+.5*max(dot(n,normalize(vN)),0.))+vL*wet*.10*pow(1.-max(dot(-v,n),0.),3.);
 if(uTorch.x>0.){float q=dot(v,uFwd),s=smoothstep(.80,.985,q)*.5+smoothstep(.955,.992,q)+.05;float l=max(dot(-v,n),0.);col+=(k*l+wet*.35*pow(l,40.))*s*26./(1.+d*d*.22)*vec3(1.,.93,.8);}
 if(AIR){float f=exp(-d*uAir.x);col=col*f+vec3(.006,.009,.012)*(1.-f);}else col=air(col,vR,d);o=vec4(col,1);}`);
const pGem = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec3 aC;uniform vec3 uOff;uniform mat4 uVP;out vec3 vR,vN,vC;void main(){vR=aP+uOff;vN=aN;vC=aC;gl_Position=uVP*vec4(vR,1);}', HDR + SKY + 'in vec3 vR,vN,vC;out vec4 o;void main(){float d=length(vR),f=max(dot(-vR/d,normalize(vN)),0.);o=vec4(vC*(.5+2.6*pow(f,2.))*exp(-d*uAir.x*.7),1);}');
let gems = { at: '', m: null, x: 0, z: 0 }; const mine = () => {
  const i = Math.floor(me.x / CELL), j = Math.floor(me.z / CELL), at = i + ',' + j; if (gems.at === at) return; const P = [], x0 = i * CELL, z0 = j * CELL, R = Math.ceil(L.view * SIZE / CELL);
  for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) for (const l of lampsIn(i + a, j + b)) for (let q = 0; q < 6; q++) { const r = (k) => hash(Math.round(l.x * 9) + q, Math.round(l.z * 9), 40 + k), lean = L.air ? [-Math.cos(l.a) * 0.7, 0.35, -Math.sin(l.a) * 0.7] : [0, 1, 0], up = unit(lean.map((v, k) => v + (r(k) - 0.5) * 1.3)), s = unit(cross(up, [0.3, 0.1, 0.9])), t = cross(up, s), len = 0.22 + 0.5 * r(4), w = 0.05 + 0.05 * r(5), o = [l.x - x0 + Math.cos(l.a) * 0.22, l.y - (L.air ? 0.1 : 0.55), l.z - z0 + Math.sin(l.a) * 0.22];
    for (let k = 0; k < 5; k++) { const e = [k, k + 1].map((v) => { const g = v / 5 * 6.283; return s.map((sv, m) => sv * Math.cos(g) + t[m] * Math.sin(g)); }), n = unit(e[0].map((v, m) => v + e[1][m])), pt = (v, h, f) => o.map((ov, m) => ov + up[m] * h + v[m] * f); for (const v of [pt(e[0], 0, w), pt(e[1], 0, w), pt(e[0], len * 0.75, w), pt(e[0], len * 0.75, w), pt(e[1], 0, w), pt(e[1], len * 0.75, w), pt(e[0], len * 0.75, w), pt(e[1], len * 0.75, w), pt(e[0], len, 0)]) P.push(...v, ...n, ...l.c); } }
  if (gems.m) gems.m.free(); gems = { at, m: mesh(P, [3, 3, 3]), x: x0, z: z0 };
};
```

## 8. Camera look

{{look}}

## 9. Movement and sound

- The body is two balls (knees and chest) pushed out of the rock along the field's slope. That one rule gives walls, ceilings, slopes and low passages.
- **Falling is part of floating worlds.** Remember the last safe spot and return there. Never leave the player falling.
- Caves echo: lengthen `burst` and add a quiet drip at random times.

{{player}}

```js
const WALK = 1.9, RUN = 4.2, BODY = 0.32, me = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, bob: 0, sway: 0, ground: true, wet: false, torch: Q.has('torch') || (L.air && !Q.has('dark')) ? 1 : 0, fell: 0, safe: null, air: 0 };
const place = (x, y, z) => { me.x = x; me.z = z; me.y = y + 0.4; me.vy = 0; for (let i = 0; i < 90; i++) update(1 / 60); me.fell = 0; }, stuck = () => field(me.x, me.y + 0.9, me.z) < 0.02 || !Number.isFinite(me.x + me.y + me.z);
const update = (dt) => {
  steer(dt); if (me.ground && key.Space) { me.vy = 4.4; me.ground = false; me.air = 1; }
  let floor = false; const n = 4, h = dt / n; for (let s = 0; s < n; s++) {
    me.vy = Math.max(-25, me.vy - 11 * h); me.x += me.vx * h; me.z += me.vz * h; me.y += me.vy * h;
    for (let k = 0; k < 3; k++) for (const up of [BODY, 0.9, 1.45]) { const f = field(me.x, me.y + up, me.z); if (f >= BODY) continue; const g = unit(uphill(me.x, me.y + up, me.z)), p = Math.min(BODY - f, 0.12); if (up === BODY && g[1] > 0.62) { me.y += p / Math.max(g[1], 0.5); floor = true; if (me.vy < 0) me.vy = 0; } else { me.x += g[0] * p; me.y += g[1] * p; me.z += g[2] * p; if (g[1] < -0.3 && me.vy > 0) me.vy = 0; } }
  }
  me.air = floor ? 0 : me.air + dt; me.ground = me.air < 0.12; if (floor && field(me.x, me.y - 0.4, me.z) < -0.05) me.safe = [me.x, me.y, me.z]; if (me.safe && me.y < me.safe[1] - 22) { [me.x, me.y, me.z] = me.safe; me.vx = me.vy = me.vz = 0; me.fell = 1; me.yaw += Math.PI; }
  strides(dt, me.ground ? Math.hypot(me.vx, me.vz) : 0);
};
const aim = (x, z) => { me.yaw = Math.atan2(x - me.x, me.z - z); }, seek = (score) => { let best = null, top = -1e9; for (let j = -4; j < 5; j++) for (let i = -4; i < 5; i++) { const s = score(node(i, j)); if (s > top) { top = s; best = node(i, j); } } return best; };
const exits = (n) => [...link(n.i, n.j), ...link(n.i - 1, n.j).filter((k) => !k.v), ...link(n.i, n.j - 1).filter((k) => k.v)], view = (n, back) => { const k = exits(n)[0], o = k.a === n ? k.b : k.a, a = Math.atan2(o.z - n.z, o.x - n.x); place(n.x - Math.cos(a) * n.r * back, n.y, n.z - Math.sin(a) * n.r * back); aim(o.x, o.z); };
const VIEWS = {
  spawn: () => view(seek((n) => lampsIn(n.i, n.j).length * 3 - Math.hypot(n.i, n.j)), 0.45),
  hall: () => view(seek((n) => n.r + lampsIn(n.i, n.j).length * 4), 0.6),
  tunnel: () => { const k = link(0, 0)[0], t = 0.33, a = Math.atan2(k.b.z - k.a.z, k.b.x - k.a.x) + 1.571, s = k.bow * Math.sin(Math.PI * t) ** 2, x = mix(k.a.x, k.b.x, t) + Math.cos(a) * s, z = mix(k.a.z, k.b.z, t) + Math.sin(a) * s; place(x, onLink(k, x, z).y, z); aim(mix(k.a.x, k.b.x, 0.5) + Math.cos(a) * k.bow, mix(k.a.z, k.b.z, 0.5) + Math.sin(a) * k.bow); },
  edge: () => { const n = seek((q) => q.r - Math.abs(q.i) - Math.abs(q.j)); place(n.x, n.y, n.z + n.r * 0.55); me.yaw = 0.5; me.pitch = -0.25; }
};
(VIEWS[Q.get('view')] || VIEWS.spawn)(); if (Q.get('yaw')) me.yaw = +Q.get('yaw');
```

## 10. Draw and frame loop

```js
const draw = (t) => {
  mine(); const e = eyes(), c = e.cam, vp = lens(e.right, e.up, e.fwd, ...e.tan, 0.06, 900), fog = [L.fog, 0.02, -20, L.cloud], now = calm ? 0 : t % 4000;
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.ms); gl.viewport(0, 0, RT.w, RT.h); gl.enable(gl.DEPTH_TEST); gl.clearColor(0.006, 0.009, 0.012, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const use = (p) => { gl.useProgram(p.p); light(p.u, day, c, fog, now); gl.uniformMatrix4fv(p.u.uVP, false, vp); if (p.u.uNoise) bind(p, 'uNoise', 0, tNoise); if (p.u.uFwd) gl.uniform3fv(p.u.uFwd, e.fwd); if (p.u.uTorch) gl.uniform4f(p.u.uTorch, me.torch, 0, 0, 0); return p.u; };
  let u = use(pRock); for (const [k, m] of chunks) { if (!m) continue; const o = k.split(',').map((q, i) => q * SIZE - c[i]); if (dot(o.map((q) => q + SIZE / 2), e.fwd) < -SIZE) continue; gl.uniform3fv(u.uOff, o); gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); }
  if (gems.m.n) { u = use(pGem); gl.uniform3f(u.uOff, gems.x - c[0], -c[1], gems.z - c[2]); gl.bindVertexArray(gems.m.vao); gl.drawArrays(gl.TRIANGLES, 0, gems.m.n); }
  if (!L.air) { gl.depthFunc(gl.LEQUAL); u = use(pSky); gl.uniform3fv(u.uR, e.right.map((q) => q * e.tan[0])); gl.uniform3fv(u.uU, e.up.map((q) => q * e.tan[1])); gl.uniform3fv(u.uF, e.fwd); full(); gl.depthFunc(gl.LESS); }
  develop(L.exposure, t);
};
```

{{loop}}

## 11. Look, fix, repeat

`?world=islands`; `view=hall`, `tunnel` or `edge`; `dark` leaves the flashlight off. Look at a hall, a tunnel and a close wall with the light on and off, over at least three seeds.

| You see | Change |
|---|---|
| Blobby, soft rock | A smaller third noise in `field`, or `STEP` 0.4 (twice the work) |
| Every room the same | Wider `room` range, or a second cross-section picked by `hash` per node |
| Black where light should reach | The lamp is inside the wall: check it in `lampsIn` |
| Blotchy light on the mesh | Too few points for so sharp a shadow: soften the `7` in `clear` |
| Walls appear in front of you | More fog or a larger `view`; the fog must win before the edge |
| Player slides or hops on the floor | The noise near the floor is too strong: widen the `ease` around `floor` |

`walkTest()` in the console walks 300 simulated seconds: `inside` and `glError` must be 0. In floating worlds `falls` counts the times it walked off an edge and was put back.
