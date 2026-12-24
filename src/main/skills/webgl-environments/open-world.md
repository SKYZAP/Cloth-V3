# Open worlds: land under a sky

A complete page for places without walls or an end: meadows, deserts, snowfields, islands, moors, other planets, and cities. The land is made in tiles around the player and thrown away behind them, so it never runs out and starts in seconds.

The `js` blocks join, in order, into one working page. Get it running unmodified, then change `WORLDS`, the plants, the structures and the colors.

## 1. References and design

- Outdoors, realism comes from **distance**: far hills turn pale and take the color of the sky. Then from the sun (one hard direction, blue shadows), then from the shape of the land. Detail up close comes last.
- Write down 4–6 traits from photographs: how high the hills are for their width, where plants stop, what color the shade is, what stands alone.
- **An endless world needs reasons to walk.** Give every view one landmark, make paths that lead to it, and hide the next one until the player crests a hill. Without that, open land is just slow.
- Leave most of it empty. Structures 150–250 m apart feel lonely; under 80 m feels like a park.
- Look at the seed from above before judging it from the ground.

## 2. Page shell

{{shell}}

{{base}}

## 3. The world as functions

**One rule: everything is a pure function of position and seed.** `height(x, z)` makes the mesh, the collisions, the plants and the tests, so they can never disagree, and a tile that was thrown away comes back exactly the same. Never use a running random number here.

- **Land** is two layers: `soft` (wide, walkable shapes) and the rough detail on top. Paths and building ground blend back to `soft`, so what you must cross is always gentle.
- **Every node is reachable.** The map is cut into large cells with one node each, and each node is joined to its neighbors by a path that stays above the sea. A site is never on an unreachable peak.
- **Plants** sit on a small grid, one possible plant per square, moved at random inside it. The square number is the seed, so collisions can ask about the plants near the player without a list of all plants.
- **Structures** are boxes returned per cell by `builds`. Anything made of boxes works: ruins, huts, walls, towers, streets.

| `WORLDS` setting | Does | Try |
|---|---|---|
| `hills`, `wide` | Height and width of the hills, meters | 14 and 260 gentle; 40 and 420 grand |
| `peaks` | Height of mountain ranges | 0 plains, 150 alpine |
| `rough` | Small bumps | 0.6 soft, 2.5 rocky |
| `sea` | Water level; land starts at about 0 | −60 for none |
| `cell` | Distance between nodes | 180; smaller is busier |
| `trees`, `rocks` | Share of squares that grow one | 0.5 forest, 0.05 lonely |
| `hour`, `fog`, `cloud` | Sun, haze per meter, cloud cover | `hour` 18.2 is a low sun, 23 is night |

- **Another kind of land** is one more entry. For canyons, step the height (`Math.round(h / 9) * 9` blended by `ease`); for craters, subtract bowls placed per cell, the way `site` places nodes; for terraces or roads, blend toward a level line.
- **Overhangs and arches cannot come from a height function.** Add them as boxes, or use `freeform.md`.

```js
const WORLDS = {
  meadow: { hills: 16, wide: 260, peaks: 70, rough: 1.1, sea: -9, cell: 180, trees: 0.42, rocks: 0.05, plant: 0, grass: 1, hour: 16.6, fog: 0.0011, cloud: 0.5, low: [0.085, 0.115, 0.03], high: [0.17, 0.16, 0.06], rock: [0.17, 0.16, 0.145], shore: [0.33, 0.28, 0.19], path: [0.2, 0.15, 0.095] },
  desert: { hills: 24, wide: 210, peaks: 60, rough: 0.5, sea: -80, cell: 230, trees: 0.012, rocks: 0.05, plant: 1, grass: 0, hour: 17.2, fog: 0.0016, cloud: 0.05, low: [0.45, 0.28, 0.14], high: [0.52, 0.35, 0.19], rock: [0.3, 0.17, 0.1], shore: [0.4, 0.3, 0.2], path: [0.38, 0.25, 0.15] },
  snow: { hills: 26, wide: 320, peaks: 120, rough: 1.4, sea: -14, cell: 210, trees: 0.2, rocks: 0.07, plant: 0, grass: 0, hour: 8.2, fog: 0.003, cloud: 0.8, low: [0.6, 0.64, 0.7], high: [0.72, 0.75, 0.8], rock: [0.13, 0.13, 0.14], shore: [0.35, 0.38, 0.42], path: [0.42, 0.42, 0.43] },
  islands: { hills: 21, wide: 190, peaks: 40, rough: 0.9, sea: 1, cell: 170, trees: 0.3, rocks: 0.06, plant: 1, grass: 1, hour: 11, fog: 0.0008, cloud: 0.4, low: [0.09, 0.13, 0.035], high: [0.13, 0.15, 0.05], rock: [0.2, 0.18, 0.16], shore: [0.52, 0.44, 0.3], path: [0.42, 0.35, 0.24] },
  city: { hills: 0, wide: 300, peaks: 0, rough: 0, sea: -80, cell: 58, trees: 0, rocks: 0, plant: 0, grass: 0, hour: 17.6, fog: 0.006, cloud: 0.7, streets: 1, low: [0.05, 0.05, 0.053], high: [0.05, 0.05, 0.053], rock: [0.1, 0.1, 0.1], shore: [0.2, 0.2, 0.2], path: [0.2, 0.2, 0.2] }
};
const NAME = WORLDS[Q.get('world')] ? Q.get('world') : 'meadow', L = { ...WORLDS[NAME] }; for (const k of ['hour', 'fog', 'cloud', 'trees', 'sea', 'peaks']) if (Q.get(k)) L[k] = +Q.get(k);
const CELL = L.cell, PAD = 15, SQUARE = 6, SLOPE = 1.05, STEP_UP = 0.5;
const soft = (x, z) => { const range = L.peaks ? ease(0.05, 0.42, fbm(x / 1500, z / 1500, 2, 40)) : 0; return L.hills * (fbm(x / L.wide, z / L.wide, 2, 1) * 1.5 + 0.12) + L.peaks * range * (0.55 + 0.6 * fbm(x / 640, z / 640, 2, 50)); };
const site = memo((i, j) => { const x = (i + 0.5 + (hash(i, j, 11) - 0.5) * 0.5) * CELL, z = (j + 0.5 + (hash(i, j, 12) - 0.5) * 0.5) * CELL; return { i, j, x, z, y: Math.max(soft(x, z), L.sea + 1.6), kind: hash(i, j, 13) }; });
const along = (x, z, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)); return Math.hypot(x - a.x - dx * t, z - a.z - dz * t); };
const trail = (x, z) => {
  if (L.streets) return { path: 0, pad: 0, y: 0 };
  const px = x + 9 * noise(x / 46, z / 46, 70), pz = z + 9 * noise(x / 46, z / 46, 71), i = Math.floor(x / CELL), j = Math.floor(z / CELL); let d = 1e9, pad = 0, y = 0;
  for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const s = site(i + a, j + b), r = Math.hypot(x - s.x, z - s.z); if (a < 2 && Math.abs(px - s.x) < CELL * 2) { d = Math.min(d, along(px, pz, s, site(i + a + 1, j + b)), along(px, pz, s, site(i + a, j + b + 1))); } if (r < PAD * 3) { pad = ease(PAD * 3, PAD, r); y = s.y; } }
  return { path: ease(13, 2.2, d), core: ease(2.4, 1.1, d), pad, y };
};
const height = (x, z) => {
  if (L.streets) return 0;
  const s = soft(x, z), t = trail(x, z), peak = clamp(s / 60), ridge = 1 - Math.abs(noise(x / 130, z / 130, 60)) * 2; let h = s + L.rough * 2.2 * fbm(x / 34, z / 34, 4, 20) + L.peaks * 0.3 * peak * ridge;
  if (NAME === 'desert') h += 5 * (1 - Math.abs(noise(x / 75 + noise(z / 120, x / 160, 81), z / 190, 80)) * 1.9);
  h = mix(h, Math.max(s, L.sea + 0.7), t.path); return mix(h, t.y, t.pad);
};
const slopeAt = (x, z) => Math.hypot(height(x + 0.6, z) - height(x - 0.6, z), height(x, z + 0.6) - height(x, z - 0.6)) / 1.2;
const builds = memo((i, j) => {
  const out = [], add = (x, y, z, w, h, d, m = 0) => out.push({ x, y, z, w: w / 2, h, d: d / 2, m }), r = (k) => hash(i * 31 + k, j * 17 - k, 90);
  if (L.streets) {
    const x0 = i * CELL + 9, z0 = j * CELL + 9, size = CELL - 18; add(x0 + size / 2, -0.4, z0 + size / 2, size + 6, 0.55, size + 6, 2); if (r(0) < 0.12) { add(x0 + size / 2, 0.15, z0 + size / 2, 5, 0.5, 5, 0); add(x0 + size / 2, 0.65, z0 + size / 2, 1.6, 7, 1.6, 0); return out; }
    const cut = r(1) < 0.7 ? 2 : 1, across = r(2) < 0.5; for (let q = 0; q < cut; q++) for (let p = 0; p < 2; p++) { const n = 10 + q * 2 + p, gap = 2.4, w = size / 2 - gap, d = size / cut - gap, h = 9 + 34 * r(n) ** 2.2, u = x0 + size / 4 + p * size / 2, v = z0 + size / cut * (q + 0.5); across ? add(u, 0.1, v, w, h, d, 1) : add(x0 + size / cut * (q + 0.5), 0.1, z0 + size / 4 + p * size / 2, d, h, w, 1); if (h > 20) add(across ? u : x0 + size / cut * (q + 0.5), h, across ? v : z0 + size / 4 + p * size / 2, 5, 3, 5, 0); }
    return out;
  }
  const s = site(i, j), { x, z, y, kind } = s;
  if (kind < 0.3) { const gap = 1.8, w = 9; for (const q of [-1, 1]) { for (const p of [-1, 1]) add(x + p * (w + gap) / 4, y - 1, z + q * 4.5, (w - gap) / 2, 2.2 + 3.4 * r(q * 3 + p + 9), 0.6); add(x + q * 4.5, y - 1, z, 0.6, 2 + 3 * r(q + 20), 9); } }
  else if (kind < 0.55) for (let k = 0; k < 9; k++) { const a = k / 9 * 6.283; if (r(k) > 0.15) add(x + Math.cos(a) * 8, y - 1, z + Math.sin(a) * 8, 1.1, 3.4 + 2 * r(k + 30), 0.8); }
  else if (kind < 0.75) { add(x + 7, y - 2, z + 6, 4.4, 20 + 9 * r(1), 4.4); add(x + 7, y - 2, z + 6, 6, 3.4, 6); }
  else if (kind < 0.9) { for (let k = 0; k < 12; k++) add(x + 5 - k * 0.75, y - 1, z - 6, 0.8, 1.3 + k * 0.3, 2.6); add(x - 5.9, y - 1, z - 6, 4, 4.9, 5); }
  return out;
});
const boxesNear = (x, z) => { const i = Math.floor(x / CELL), j = Math.floor(z / CELL), all = []; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) all.push(...builds(i + a, j + b)); return all; };
const plant = memo((i, j) => {
  const x = (i + 0.15 + 0.7 * hash(i, j, 31)) * SQUARE, z = (j + 0.15 + 0.7 * hash(i, j, 32)) * SQUARE, r = hash(i, j, 33), grove = ease(-0.25, 0.3, fbm(x / 120, z / 120, 2, 34)), tree = r < L.trees * grove * 1.4; if (!tree && r < 1 - L.rocks) return null;
  const t = trail(x, z); if (t.path > 0.35 || t.pad > 0.5) return null; const y = height(x, z); if (y < L.sea + 0.8 || (tree && (slopeAt(x, z) > 0.7 || y > L.sea + 95))) return null;
  const s = tree ? 0.75 + 0.7 * hash(i, j, 35) : 0.4 + 1.5 * hash(i, j, 35) ** 3; return { x, y, z, s, kind: tree ? L.plant : 2, yaw: hash(i, j, 36) * 6.283, r: tree ? 0.28 * s : 0.8 * s };
}, 60000);
const plantsNear = (x, z) => { const i = Math.floor(x / SQUARE), j = Math.floor(z / SQUARE), all = []; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const p = plant(i + a, j + b); if (p) all.push(p); } return all; };
const floorAt = (x, z, y) => { let f = height(x, z); for (const b of boxesNear(x, z)) if (Math.abs(x - b.x) < b.w + 0.1 && Math.abs(z - b.z) < b.d + 0.1 && b.y + b.h <= y + STEP_UP) f = Math.max(f, b.y + b.h); return f; };
const blocked = (x, z, y) => boxesNear(x, z).some((b) => Math.abs(x - b.x) < b.w + 0.3 && Math.abs(z - b.z) < b.d + 0.3 && b.y + b.h > y + STEP_UP && b.y < y + 1.75) || plantsNear(x, z).some((p) => p.r > 0.15 && (p.kind < 2 || p.s > 0.6) && Math.hypot(x - p.x, z - p.z) < p.r + 0.3);
const pushed = (x, z, y) => { for (const b of boxesNear(x, z)) { const dx = x - b.x, dz = z - b.z, px = b.w + 0.301 - Math.abs(dx), pz = b.d + 0.301 - Math.abs(dz); if (px > 0 && pz > 0 && b.y + b.h > y + STEP_UP && b.y < y + 1.75) px < pz ? x += px * (dx < 0 ? -1 : 1) : z += pz * (dz < 0 ? -1 : 1); } return [x, z]; };
```

## 4. WebGL plumbing

{{plumbing}}

## 5. Sky and air

- The sky is a function of direction. Fog fades to **the sky color in that direction**, so the horizon has no seam and hills near a low sun glow.
- Haze gets thinner with height, so valleys fill and peaks stand clear. Fog is also what hides the edge of the built land: see the far limit in section 7.
- Shade is never black: it is lit by the blue sky from above and by the ground from below (`ambient`).

{{sky}}

## 6. Shaders

- Land has no texture files. Color comes from height, slope, wetness and paths, then noise at three sizes: one hides the repeats of the next.
- Steep land turns to rock. That single rule does more than any texture.
- One shadow map covers about 90 m around the player. It moves in whole-pixel steps, or shadow edges crawl as you walk.
- **Water** is a flat sheet that only mirrors the sky. The land under it is darkened by its own depth, so shallow water is clear and deep water dark without reading the depth buffer.

```js
const col = (a) => `vec3(${a.map((v) => v.toFixed(4))})`, SHADE = SKY + `uniform sampler2DShadow uShade;uniform mat4 uShVP;uniform vec4 uTorch;uniform vec3 uFwd;
float sun(vec3 r,vec3 n){vec4 q=uShVP*vec4(r+n*.09,1);vec3 p=q.xyz*.5+.5;float k=smoothstep(.5,.42,max(abs(p.x-.5),abs(p.y-.5)));if(k<=0.||p.z>1.)return 1.;float s=0.;for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)s+=texture(uShade,vec3(p.xy+vec2(i,j)/1700.,p.z-.0007));return mix(1.,s/9.,k);}
vec3 lit(vec3 alb,vec3 r,vec3 n,float shine){float d=length(r);vec3 v=r/d;float s=max(dot(n,uSun),0.);if(s>0.)s*=sun(r,n);vec3 c=alb*(ambient(n)+uSunC*s*.9);c+=uSunC*s*shine*pow(max(dot(reflect(v,n),uSun),0.),24.);
 if(uTorch.x>0.){float k=dot(v,uFwd);c+=alb*uTorch.x*(smoothstep(.86,.985,k)*.55+smoothstep(.965,.992,k))*max(dot(-v,n),0.)*22./(1.+d*d*.3);}return air(c,r,d);}
`;
const pLand = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec2 aK;uniform vec3 uOff,uCam;uniform mat4 uVP;out vec3 vR,vN,vP;out vec2 vK;void main(){vR=aP+uOff;vP=vR+uCam;vN=aN;vK=aK;gl_Position=uVP*vec4(vR,1);}',
  HDR + SHADE + `in vec3 vR,vN,vP;in vec2 vK;out vec4 o;const float SEA=${L.sea.toFixed(2)};void main(){vec3 n=normalize(vN);vec2 q=vP.xz;float far=length(vR);vec4 a=texture(uNoise,q/310.),b=texture(uNoise,q/37.),c=texture(uNoise,q/4.3);
 float e=.012*float(textureSize(uNoise,0).x)/512.,near=smoothstep(45.,4.,far);n=normalize(n+vec3(c.a-texture(uNoise,q/4.3+vec2(e,0)).a,0,c.a-texture(uNoise,q/4.3+vec2(0,e)).a)*near*.55);
 vec3 k=mix(${col(L.low)},${col(L.high)},smoothstep(.3,.62,a.g*.6+b.r*.4));k*=.62+.5*b.g+.4*(c.r-.5);float steep=1.-normalize(vN).y;vec3 rock=${col(L.rock)}*(.55+.9*texture(uNoise,vec2(q.x+q.y,vP.y*2.3)/19.).g);
 k=mix(k,rock,smoothstep(.20,.36,steep+(b.b-.5)*.16));k=mix(k,${col(L.path)}*(.65+.7*c.g),vK.x*smoothstep(.1,.5,vK.x+b.a-.45));k=mix(k,${col(L.shore)}*(.8+.4*c.b),smoothstep(2.2,.5,vP.y-SEA+(b.g-.5)*1.6));
 ${L.streets ? `vec2 g=abs(mod(q+${CELL / 2}.,${CELL}.)-${CELL / 2}.),m=mod(q,6.);float edge=min(g.x,g.y),mark=step(min(g.x,g.y),.07)*step(8.,max(g.x,g.y))*step(3.,g.x<g.y?m.y:m.x);k=vec3(.045,.046,.05)*(.6+.8*c.r);k=mix(k,vec3(.42,.4,.33),mark*smoothstep(.3,.6,b.g+.2));` : ''}
 float wet=smoothstep(.55,.0,vP.y-SEA);k*=1.-.45*wet;vec3 cc=lit(k,vR,n,${L.streets ? '.35*smoothstep(.5,.62,b.r)' : '.05+.35*wet'});float deep=max(SEA-vP.y,0.);if(deep>0.){float len=deep*(1.+min(far/max(uCam.y-SEA,.4),5.));cc=cc*exp(-vec3(.62,.17,.13)*len)+vec3(.004,.024,.026)*(1.-exp(-len*.3))*(uHaze*2.);}
 o=vec4(cc,1);}`);
const pThing = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec3 aC;layout(location=3)in vec4 aI;layout(location=4)in float aY;uniform vec3 uOff;uniform mat4 uVP;uniform float uTime;out vec3 vR,vN,vC;void main(){float c=cos(aY),s=sin(aY);vec3 p=aP*aI.w;p=vec3(p.x*c+p.z*s,p.y,p.z*c-p.x*s);float w=aC.g>aC.r*1.2?.012*aP.y*aP.y*.12:0.;p.x+=sin(uTime*1.3+aI.x*.3+aP.y*.4)*w;vR=p+aI.xyz+uOff;vN=vec3(aN.x*c+aN.z*s,aN.y,aN.z*c-aN.x*s);vC=aC*(.8+.4*fract(aY*7.3));gl_Position=uVP*vec4(vR,1);}',
  HDR + SHADE + 'in vec3 vR,vN,vC;out vec4 o;void main(){vec3 q=(vR+uCam)*.23;float t=texture(uNoise,q.xz+q.y*.7).a;o=vec4(lit(vC*(.45+1.1*t),vR,normalize(vN),.02),1);}');
const pBox = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=1)in vec3 aN;layout(location=2)in vec2 aK;uniform vec3 uOff,uCam;uniform mat4 uVP;out vec3 vR,vN,vP;flat out vec2 vK;void main(){vR=aP+uOff;vP=vR+uCam;vN=aN;vK=aK;gl_Position=uVP*vec4(vR,1);}',
  HDR + SHADE + `in vec3 vR,vN,vP;flat in vec2 vK;out vec4 o;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);}void main(){vec3 n=normalize(vN);vec2 u=abs(n.y)>.5?vP.xz:abs(n.x)>.5?vP.zy:vP.xy;vec4 a=texture(uNoise,u/9.),b=texture(uNoise,u/2.1);vec3 k=vec3(.25,.24,.215),add=vec3(0);float d=length(vR);
 if(vK.x<.5){vec2 q=u/vec2(1.1,.5);q.x+=.5*mod(floor(q.y),2.);vec2 f=abs(fract(q)-.5);k*=(.65+.5*h(floor(q)))*(.55+.8*a.g)*(1.-.5*smoothstep(.44,.49,max(f.x,f.y))*smoothstep(40.,8.,d));k=mix(k,vec3(.07,.1,.035),smoothstep(.5,.75,a.r)*.6);}
 else if(vK.x<1.5){k=mix(vec3(.21,.12,.09),vec3(.24,.225,.2),vK.y)*(.6+.7*a.g);if(abs(n.y)<.5){vec2 q=vec2(u.x/2.3,(u.y-.1)/3.2),i=floor(q),f=fract(q);float w=step(.24,f.x)*step(f.x,.76)*step(.28,f.y)*step(f.y,.80);float on=step(.86,h(i+floor(vK.y*91.)+floor(n.xz*3.).x));float s=min(min(f.x-.24,.76-f.x),min(f.y-.28,.8-f.y));k=mix(k*(1.-.35*smoothstep(-.05,0.,s)),vec3(.018,.022,.028),w);add=w*on*vec3(1.25,.72,.3)*(.5+.6*a.r)*smoothstep(.34,.12,uZen.b);}}
 else k=vec3(.17,.168,.16)*(.7+.5*a.g)*(1.-.35*smoothstep(.47,.5,max(abs(fract(u.x/1.5)-.5),abs(fract(u.y/1.5)-.5))));
 o=vec4(lit(k*(.8+.4*b.a),vR,n,.03)+add*exp(-d*uAir.x),1);}`);
const pSea = prog(HDR + 'uniform mat4 uVP;uniform vec3 uCam;out vec3 vR;void main(){vec2 q=vec2(gl_VertexID==1||gl_VertexID==2||gl_VertexID==4?1:-1,gl_VertexID>1&&gl_VertexID!=3?1:-1);vR=vec3(q*3500.,' + L.sea.toFixed(2) + '-uCam.y).xzy;gl_Position=uVP*vec4(vR,1);}',
  HDR + SKY + 'in vec3 vR;out vec4 o;void main(){float d=length(vR);vec3 v=vR/d;vec2 q=vR.xz+uCam.xz;float f=1./(1.+d*.02);vec2 w=(texture(uNoise,q/23.+uTime*.006).gb+texture(uNoise,q/7.-uTime*.011).gb-1.)*.22*f;vec3 n=normalize(vec3(w.x,1,w.y)),r=reflect(v,n);r.y=abs(r.y);float k=.02+.98*pow(1.-max(dot(-v,n),0.),5.);vec3 c=sky(r,false)+uSunC*2.5*pow(max(dot(r,uSun),0.),380.);o=vec4(mix(haze(v),c,exp(-d*uAir.x*.8)),max(k,1.-exp(-d*uAir.x*.8)));}');
const pBlade = prog(HDR + SKY + `uniform mat4 uVP;uniform vec3 uFrom;uniform sampler2D uPatch;uniform vec2 uCorner;out vec3 vR;out float vH;flat out float vT;float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){int id=gl_InstanceID;vec2 g=vec2(id%130,id/130)-65.;int leaf=gl_VertexID/9;vec2 c=floor(uCam.xz/.36)+g;vec2 m=mod(c,4096.)+float(leaf)*17.;vec2 p=(c+vec2(h(m),h(m+7.)))*.36;vec4 t=texture(uPatch,(p-uCorner+.5)/64.);vec2 w=p-uCam.xz;float d=length(w),keep=step(h(m+3.)+.05,t.g*smoothstep(23.,12.,d));float a=h(m+5.)*6.283,H=(.12+.42*h(m+9.)*texture(uNoise,p/31.).r*1.6)*keep;int i=gl_VertexID%9;i=i<3?i:i<6?(i==3?1:i==4?3:2):i-4;float y=float(i/2)*.5,x=(i==4?0.:float(i%2)*2.-1.)*(.012+d*.0011)*(1.-y*.4);
 vec2 bend=(vec2(cos(a),sin(a))*.35+.35*(texture(uNoise,p/40.+uTime*.012).rg-.35))*y*y*H;vR=vec3(w.x+cos(a+1.57)*x+bend.x,t.r-uCam.y+y*H,w.y+sin(a+1.57)*x+bend.y);vH=y;vT=h(m+11.);gl_Position=keep<.5?vec4(2,2,2,1):uVP*vec4(vR,1);}`,
  HDR + SHADE + `in vec3 vR;in float vH;flat in float vT;out vec4 o;void main(){o=vec4(lit(mix(${col(L.low)}*.55,${col(L.high)}*1.35,vH*(.6+.5*vT)),vR,normalize(vec3(0,1,0)+uSun*.35),0.),1);}`);
const pDepth = prog(HDR + 'layout(location=0)in vec3 aP;layout(location=3)in vec4 aI;layout(location=4)in float aY;uniform vec3 uOff;uniform float uMany;uniform mat4 uVP;void main(){vec3 p=aP;if(uMany>.5){float c=cos(aY),s=sin(aY);p=aP*aI.w;p=vec3(p.x*c+p.z*s,p.y,p.z*c-p.x*s)+aI.xyz;}gl_Position=uVP*vec4(p+uOff,1);}', HDR + 'void main(){}');
```

## 7. Tiles, plants and structures

- Land is a tree of square tiles: big ones far away, split into four when close. Every tile has the same number of triangles, so the cost stays level however far you see. A tile keeps drawing until all four of its children are ready, so holes never flash.
- **Skirts** (a short wall hanging from each tile edge) hide the cracks between two sizes.
- Everything is drawn relative to the camera. Positions far from zero lose precision in a 32-bit float, and things start to shake after a few kilometers.
- Build only for a few milliseconds per frame (`stream`). A long hitch is worse than a hill that appears a moment later in the haze.

```js
const TILE = 40, SMALL = 40, BIG = 1280, REACH = 2, tiles = new Map(); let jobs = [];
const makeTile = (x0, z0, size) => {
  const n = TILE + 1, d = size / TILE, w = n + 2, H = new Float32Array(w * w), P = [], I = []; for (let b = 0; b < w; b++) for (let a = 0; a < w; a++) H[b * w + a] = height(x0 + (a - 1) * d, z0 + (b - 1) * d);
  const put = (a, b, drop) => { const c = (b + 1) * w + a + 1, m = unit([H[c - 1] - H[c + 1], 2 * d, H[c - w] - H[c + w]]), t = trail(x0 + a * d, z0 + b * d); P.push(a * d, H[c] - drop, b * d, ...m, t.core ? Math.max(t.core, t.pad * 0.55) : t.pad * 0.55, 0); return P.length / 8 - 1; };
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) put(a, b, 0); for (let b = 0; b < TILE; b++) for (let a = 0; a < TILE; a++) { const q = b * n + a; I.push(q, q + n, q + 1, q + 1, q + n, q + n + 1); }
  for (const f of [(k) => [k, 0], (k) => [k, TILE], (k) => [0, k], (k) => [TILE, k]]) { let was = -1, top = -1; for (let k = 0; k < n; k++) { const [a, b] = f(k), q = b * n + a, s = put(a, b, d * 1.5); if (k) I.push(top, was, q, q, was, s); was = s; top = q; } }
  return mesh(P, [3, 3, 2], I);
};
const CUBE = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], boxMesh = (list, x0, z0) => { const P = []; for (const b of list) for (const n of CUBE) { const u = n[1] ? [1, 0, 0] : [0, 1, 0], v = cross(n, u), c = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; for (const [s, t] of c) { const q = [0, 1, 2].map((k) => n[k] + u[k] * s + v[k] * t); P.push(b.x - x0 + q[0] * b.w, b.y + (q[1] + 1) / 2 * b.h, b.z - z0 + q[2] * b.d, ...n, b.m, hash(Math.round(b.x), Math.round(b.z), 95)); } } return mesh(P, [3, 3, 2]); };
const shape = (parts) => { const P = []; for (const f of parts) f((p, n, c) => P.push(...p, ...n, ...c)); return P; };
const cone = (y0, y1, r0, r1, c, sides = 9) => (put) => { for (let i = 0; i < sides; i++) { const a = i / sides * 6.283, b = (i + 1) / sides * 6.283, k = (r0 - r1) / (y1 - y0), p = (t, r, y) => [Math.cos(t) * r * (1 + 0.12 * Math.sin(t * 5 + y0 * 9)), y, Math.sin(t) * r * (1 + 0.12 * Math.sin(t * 5 + y0 * 9))], n = (t) => unit([Math.cos(t), k, Math.sin(t)]); for (const [t, r, y] of [[a, r0, y0], [a, r1, y1], [b, r1, y1], [a, r0, y0], [b, r1, y1], [b, r0, y0]]) put(p(t, r, y), n(t), c.map((q) => q * (0.6 + 0.4 * (y - y0) / (y1 - y0)))); } };
const lump = (x, y, z, r, flat, c, k0) => (put) => { const at = (i, j) => { const a = i / 9 * 6.283, b = j / 6 * Math.PI, d = [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)], s = r * (0.86 + 0.3 * hash(i % 9, j === 0 || j === 6 ? 99 : j, k0)); return [[x + d[0] * s, y + d[1] * s * flat, z + d[2] * s], d]; }; for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) for (const [a, b] of [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]]) { const [p, n] = at(a, b); put(p, n, c.map((q) => q * (0.65 + 0.35 * n[1]))); } };
const bark = [0.1, 0.07, 0.05], leaf = NAME === 'snow' ? [0.09, 0.13, 0.1] : [0.035, 0.085, 0.03], KINDS = [
  shape([cone(-0.5, 2.2, 0.22, 0.16, bark), cone(1.1, 3.9, 1.75, 0.25, leaf), cone(2.7, 5.4, 1.35, 0.18, leaf), cone(4.3, 7.2, 0.95, 0.02, leaf)]),
  NAME === 'desert' ? shape([cone(-0.4, 3.4, 0.26, 0.2, [0.07, 0.12, 0.05]), cone(1.5, 2.7, 0.62, 0.42, [0.07, 0.12, 0.05])]) : shape([cone(-0.5, 2.9, 0.2, 0.12, bark), lump(0, 3.9, 0, 1.6, 0.8, [0.06, 0.12, 0.03], 1), lump(0.9, 3.2, 0.5, 1.1, 0.8, [0.05, 0.11, 0.03], 2), lump(-0.8, 3.3, -0.6, 1.1, 0.8, [0.06, 0.11, 0.03], 3)]),
  shape([lump(0, 0.2, 0, 1, 0.75, L.rock.map((q) => q * 1.1), 4)])
].map((P) => { const m = mesh(P, [3, 3, 3]), ib = gl.createBuffer(); gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(3, 1); gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(4, 1); return { ...m, inst: ib, count: 0, close: 0 }; });
const SPOT = SQUARE * 8, spots = new Map(); let grown = { at: '', x: 0, z: 0 }, houses = { at: '', m: null, x: 0, z: 0 }, turf = { x: 1e9, z: 1e9 };
const grow = () => {
  const ci = Math.floor(me.x / SPOT), cj = Math.floor(me.z / SPOT), R = 7, at = ci + ',' + cj; if (grown.at === at) return 0; const want = []; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= R * R) want.push([ci + i, cj + j]); want.sort((a, b) => Math.hypot(a[0] - ci, a[1] - cj) - Math.hypot(b[0] - ci, b[1] - cj));
  const next = want.find(([i, j]) => !spots.has(i + ',' + j)); if (next) { const list = []; for (let b = 0; b < 8; b++) for (let a = 0; a < 8; a++) { const p = plant(next[0] * 8 + a, next[1] * 8 + b); if (p) list.push(p); } spots.set(next.join(), list); return want.length - spots.size > 0 ? want.length : 1; }
  grown = { at, x: ci * SPOT, z: cj * SPOT }; const keep = new Set(want.map(String)); for (const k of [...spots.keys()]) if (!keep.has(k)) spots.delete(k); const all = want.flatMap((k) => spots.get(k.join())), near = want.filter(([i, j]) => Math.hypot(i - ci, j - cj) < 2.9).flatMap((k) => spots.get(k.join())).length;
  KINDS.forEach((k, n) => { const mine = all.filter((p) => p.kind === n); k.count = mine.length; k.close = all.slice(0, near).filter((p) => p.kind === n).length; gl.bindBuffer(gl.ARRAY_BUFFER, k.inst); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mine.flatMap((p) => [p.x - grown.x, p.y, p.z - grown.z, p.s, p.yaw])), gl.DYNAMIC_DRAW); }); return 0;
};
const raise = () => { const i = Math.floor(me.x / CELL), j = Math.floor(me.z / CELL), at = i + ',' + j; if (houses.at === at) return; const R = L.streets ? 8 : 4, all = []; for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) all.push(...builds(i + a, j + b)); if (houses.m) houses.m.free(); houses = { at, m: boxMesh(all, i * CELL, j * CELL), x: i * CELL, z: j * CELL }; };
const tPatch = tex(64, 64, gl.RGBA32F, gl.RGBA, gl.FLOAT, null, gl.NEAREST, gl.CLAMP_TO_EDGE), smooth = gl.getExtension('OES_texture_float_linear'); if (smooth) for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
let sow = null; const mow = () => {
  if (!L.grass || !smooth) return 0; if (!sow) { if (Math.hypot(me.x - turf.x - 32, me.z - turf.z - 32) < 7) return 0; sow = { x: Math.round(me.x) - 32, z: Math.round(me.z) - 32, row: 0, d: new Float32Array(64 * 64 * 4) }; }
  for (let a = 0; a < 64; a++) { const x = sow.x + a, z = sow.z + sow.row, y = height(x, z), t = trail(x, z); sow.d.set([y, (1 - Math.max(t.core || 0, t.pad)) * ease(L.sea + 0.9, L.sea + 2, y) * ease(0.75, 0.4, slopeAt(x, z)), 0, 1], (sow.row * 64 + a) * 4); }
  if (++sow.row === 64) { gl.bindTexture(gl.TEXTURE_2D, tPatch); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RGBA, gl.FLOAT, sow.d); turf = sow; sow = null; return 0; } return 1;
};
const choose = () => {
  const show = [], need = [], used = new Set(), id = (x, z, s) => s + ':' + x + ':' + z, visit = (x, z, s) => { const k = id(x, z, s), far = Math.hypot(Math.max(x - me.x, 0, me.x - x - s), Math.max(z - me.z, 0, me.z - z - s)), has = tiles.has(k); used.add(k); if (!has) need.push([far + s * 0.1, x, z, s, k]); if (s > SMALL && far < s * 1.1) { const h = s / 2, kids = [[x, z], [x + h, z], [x, z + h], [x + h, z + h]], before = show.length, all = kids.map(([a, b]) => visit(a, b, h)).every(Boolean); if (all) return true; show.length = before; } if (has) show.push([x, z, s, tiles.get(k)]); return has; };
  const i = Math.floor(me.x / BIG), j = Math.floor(me.z / BIG); for (let b = -REACH; b <= REACH; b++) for (let a = -REACH; a <= REACH; a++) visit((i + a) * BIG, (j + b) * BIG, BIG); for (const [k, m] of tiles) if (!used.has(k)) { m.free(); tiles.delete(k); } need.sort((a, b) => a[0] - b[0]); jobs = need; return show;
};
let shown = []; const stream = (ms) => { const until = performance.now() + ms; let left = 1; raise(); while (left && performance.now() < until) { shown = choose(); left = jobs.length; if (left) { for (const [, x, z, s, k] of jobs.slice(0, 4)) { tiles.set(k, makeTile(x, z, s)); if (performance.now() > until) break; } } else left = grow() || mow(); } return left; };
```

## 8. Camera look

Keep it lighter than indoors: bright scenes show grain and fringing sooner.

{{look}}

## 9. Movement and sound

- Feet follow `floorAt`. Steps up to 0.5 m are climbed, steeper land than `SLOPE` is not, and deep water makes the player swim.
- **Stepping down beside a wall must not trap the player:** the wall is suddenly too tall to step on and blocks every way out. `pushed` moves the player clear.
- Wind replaces the lamp hum. Raise it with height.
- For a car, boat or glider, keep `floorAt` and `blocked` and change only `update`: open worlds larger than 1 km across need something faster than walking.

{{player}}

```js
const WALK = 2.3, RUN = 6.2, me = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, bob: 0, sway: 0, ground: true, wet: false, torch: Q.has('torch') ? 1 : 0, fell: 0 };
const stand = (x, z) => { const y = height(x, z); return !blocked(x, z, y) && y > L.sea + 0.3; };
const settle = (x, z) => { for (let k = 0; k < 400; k++) { const a = k * 2.4, r = Math.sqrt(k) * 1.1, u = x + Math.cos(a) * r, v = z + Math.sin(a) * r; if (stand(u, v)) return Object.assign(me, { x: u, z: v, y: floorAt(u, v, height(u, v)), vy: 0 }); } };
const face = (x, z) => { me.yaw = Math.atan2(x - me.x, me.z - z); };
const VIEWS = {
  spawn: () => { const a = site(0, 0), b = site(0, -1); L.streets ? settle(0, 26) : settle(mix(a.x, b.x, 0.22), mix(a.z, b.z, 0.22)); L.streets ? face(0, -99) : face(b.x, b.z); },
  vista: () => { let best = -1e9, p = [0, 0]; for (let k = 0; k < 900; k++) { const x = (hash(k, 1, 5) - 0.5) * 1600, z = (hash(k, 2, 5) - 0.5) * 1600, y = height(x, z), s = y + (stand(x, z) ? 0 : -1e3); if (s > best) { best = s; p = [x, z]; } } settle(...p); let low = 1e9; for (let a = 0; a < 6.28; a += 0.2) { let s = 0; for (const d of [15, 60, 200, 500]) s += height(me.x + Math.sin(a) * d, me.z - Math.cos(a) * d); if (s < low) { low = s; me.yaw = a; } } me.pitch = -0.12; },
  site: () => { const want = +(Q.get('kind') || 0.2); for (let k = 0; k < 400; k++) { const s = site(Math.round(Math.sqrt(k) * Math.cos(k)), Math.round(Math.sqrt(k) * Math.sin(k))); if (Math.abs(s.kind - want) < 0.1) { settle(s.x + 14, s.z + 17); face(s.x, s.z); return; } } },
  shore: () => { for (let k = 0; k < 6000; k++) { const x = (hash(k, 3, 5) - 0.5) * 2400, z = (hash(k, 4, 5) - 0.5) * 2400, y = height(x, z); if (y > L.sea + 0.4 && y < L.sea + 1.3) { settle(x, z); for (let a = 0; a < 6.28; a += 0.3) if (height(x + Math.sin(a) * 30, z - Math.cos(a) * 30) < L.sea - 2) { me.yaw = a; me.pitch = -0.1; return; } } } },
  trees: () => { let best = -1; for (let k = 0; k < 500; k++) { const x = (hash(k, 5, 5) - 0.5) * 900, z = (hash(k, 6, 5) - 0.5) * 900, n = plantsNear(x, z).filter((p) => p.kind < 2).length; if (n > best && stand(x, z)) { best = n; settle(x, z); } } }
};
(VIEWS[Q.get('view')] || VIEWS.spawn)(); if (Q.get('yaw')) me.yaw = +Q.get('yaw');
const stuck = () => blocked(me.x, me.z, me.y) || me.y < height(me.x, me.z) - 0.3 && me.y < L.sea - 2 || !Number.isFinite(me.x + me.y + me.z);
const update = (dt) => {
  steer(dt); const deep = L.sea - 1.25, slowed = me.y < L.sea - 0.3 ? 0.45 : 1; me.wet = me.y < L.sea;
  for (let i = 0; i < 4; i++) { const go = (nx, nz) => { if (blocked(nx, nz, me.y)) return false; const a = floorAt(me.x, me.z, me.y), b = floorAt(nx, nz, me.y), d = Math.hypot(nx - me.x, nz - me.z); if (me.ground && b - a > STEP_UP) return false; if (me.ground && b > deep && slopeAt(nx, nz) > SLOPE && height(nx, nz) - height(me.x, me.z) > d * SLOPE) return false; me.x = nx; me.z = nz; return true; }; if (!go(me.x + me.vx * slowed * dt / 4, me.z)) me.vx *= 0.5; if (!go(me.x, me.z + me.vz * slowed * dt / 4)) me.vz *= 0.5; }
  const f = Math.max(floorAt(me.x, me.z, me.y), deep); if (me.ground && key.Space) { me.vy = 4.6; me.ground = false; } me.vy -= 12 * dt; me.y += me.vy * dt; if (me.y <= f || (me.ground && me.y - f < 0.45)) { me.y = me.ground || me.vy > -2 ? mix(me.y, f, Math.min(1, dt * 18)) : f; if (me.y < f) me.y = f; me.vy = 0; me.ground = true; } else if (me.y - f > 0.45) me.ground = false; [me.x, me.z] = pushed(me.x, me.z, me.y); strides(dt, Math.hypot(me.vx, me.vz) * slowed);
};
```

## 10. Draw and frame loop

```js
const SHADOW = 1700, HALF = 48, tShade = tex(SHADOW, SHADOW, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); const fShade = fbo(tShade, gl.DEPTH_ATTACHMENT); gl.drawBuffers([gl.NONE]);
const day = daylight(L.hour), FOG = [L.fog, 0.012, Math.max(L.sea, 0), L.cloud];
const draw = (t) => {
  const e = eyes(), c = e.cam, now = calm ? 0 : t % 4000, off = (x, z) => [x - c[0], -c[1], z - c[2]], s = day.sun, r = unit(cross([0, 1, 0], s)), up = cross(s, r), px = 2 * HALF / SHADOW, snap = (a) => { const d = dot(c, a); return d - Math.floor(d / px) * px; }, sx = snap(r), sy = snap(up);
  const sh = new Float32Array([r[0] / HALF, up[0] / HALF, -s[0] / 160, 0, r[1] / HALF, up[1] / HALF, -s[1] / 160, 0, r[2] / HALF, up[2] / HALF, -s[2] / 160, 0, sx / HALF, sy / HALF, 0, 1]);
  const vp = lens(e.right, e.up, e.fwd, ...e.tan, 0.09, 6000), seen = ([x, z, size]) => { const h = size * 0.72 + 60; return (x + size / 2 - c[0]) * e.fwd[0] + (z + size / 2 - c[2]) * e.fwd[2] > -h; };
  gl.enable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, fShade); gl.viewport(0, 0, SHADOW, SHADOW); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(pDepth.p); gl.uniformMatrix4fv(pDepth.u.uVP, false, sh); gl.uniform1f(pDepth.u.uMany, 0); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2);
  for (const [x, z, size, m] of shown) if (Math.hypot(x + size / 2 - c[0], z + size / 2 - c[2]) < size * 0.71 + HALF * 1.5) { gl.uniform3fv(pDepth.u.uOff, off(x, z)); gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); }
  gl.uniform3fv(pDepth.u.uOff, off(houses.x, houses.z)); gl.bindVertexArray(houses.m.vao); if (houses.m.n) gl.drawArrays(gl.TRIANGLES, 0, houses.m.n); gl.uniform1f(pDepth.u.uMany, 1); gl.uniform3fv(pDepth.u.uOff, off(grown.x, grown.z)); for (const k of KINDS) if (k.close) { gl.bindVertexArray(k.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, k.n, k.close); } gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.ms); gl.viewport(0, 0, RT.w, RT.h); gl.clear(gl.DEPTH_BUFFER_BIT);
  const use = (p) => { gl.useProgram(p.p); light(p.u, day, c, FOG, now); gl.uniformMatrix4fv(p.u.uVP, false, vp); if (p.u.uShVP) gl.uniformMatrix4fv(p.u.uShVP, false, sh); if (p.u.uShade) bind(p, 'uShade', 1, tShade); if (p.u.uNoise) bind(p, 'uNoise', 0, tNoise); if (p.u.uTorch) gl.uniform4f(p.u.uTorch, me.torch, 0, 0, 0); if (p.u.uFwd) gl.uniform3fv(p.u.uFwd, e.fwd); return p.u; };
  let u = use(pLand); for (const q of shown) if (seen(q)) { gl.uniform3fv(u.uOff, off(q[0], q[1])); gl.bindVertexArray(q[3].vao); gl.drawElements(gl.TRIANGLES, q[3].n, gl.UNSIGNED_INT, 0); }
  u = use(pBox); gl.uniform3fv(u.uOff, off(houses.x, houses.z)); gl.bindVertexArray(houses.m.vao); if (houses.m.n) gl.drawArrays(gl.TRIANGLES, 0, houses.m.n);
  u = use(pThing); gl.uniform3fv(u.uOff, off(grown.x, grown.z)); for (const k of KINDS) if (k.count) { gl.bindVertexArray(k.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, k.n, k.count); }
  if (L.grass && smooth && turf.x < 1e8) { u = use(pBlade); bind(pBlade, 'uPatch', 2, tPatch); gl.uniform2f(u.uCorner, turf.x, turf.z); gl.bindVertexArray(blank); gl.drawArraysInstanced(gl.TRIANGLES, 0, 45, 16900); }
  gl.depthFunc(gl.LEQUAL); u = use(pSky); gl.uniform3fv(u.uR, e.right.map((q) => q * e.tan[0])); gl.uniform3fv(u.uU, e.up.map((q) => q * e.tan[1])); gl.uniform3fv(u.uF, e.fwd); full();
  if (L.sea > -60) { use(pSea); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 6); gl.disable(gl.BLEND); } gl.depthFunc(gl.LESS);
  develop(0.95 + 1.1 * ease(0.3, 0.02, day.zenith[2]), t);
};
```

{{loop}}

## 11. Look, fix, repeat

`?world=desert`, `snow`, `islands` or `city`; `view=vista`, `site&kind=0.6`, `shore` or `trees`; `hour=23&torch=1` for night. Look at a vista, a path, a close-up of the ground and a site, over at least three seeds.

| You see | Change |
|---|---|
| Hills look like toys | Raise `wide` before `hills`; add haze; check the 1.65 m eye height against a tree |
| Same bump everywhere | Another noise layer that switches the first on and off over 1–2 km |
| A hard edge at the horizon | More `fog`, or a larger `REACH` |
| Land pops as you walk | Split tiles sooner (`far < s * 1.1`) |
| Flat, gray light | Lower the sun: `hour` 7–9 or 16–18 |
| Plants in rows | Move them further inside their square, and vary size more than kind |
| Nothing to do | A landmark in view from every node |

`walkTest()` in the console walks 300 simulated seconds: `inside` and `glError` must be 0, and `far` should be well over 100 m.
