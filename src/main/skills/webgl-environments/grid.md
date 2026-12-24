# Grid interiors: rooms, corridors, mazes and dungeons

A complete page for closed places with flat floors and straight walls: offices, corridors, basements, stations, hotels, pools, crypts, dungeons. The graphics card makes everything at load, and the light is traced, which is what carries the realism indoors.

## Order of work

Follow this order. Each step depends on the one before it, and light matters more than detail: plain boxes with believable light look more real than detailed models with flat light.

1. **References:** list the traits that create the mood, then design your own place.
2. **Decide what carries the realism:** for interiors, it is light.
3. **Floor plan:** long hallways, a maze and strange rooms carved out of a seeded grid, with every area reachable.
4. **Shapes:** walls from the grid, plus thin trim.
5. **Textures:** tiling sheets, then wear placed by world position.
6. **Light:** trace it once at load, look it up while walking.
7. **Live ray tracing and water (optional):** switch them on with one setting each, then tune.
8. **Camera look:** glow, film contrast, grain, dark corners.
9. **Movement and sound.**
10. **Look, fix, repeat:** 2–3 passes over several views, then a walking test.

The `js` blocks below join, in order, into one working page. Copy them, get the unmodified page running, then change the plan, palette, motifs and props. Do not ship the sample look as your own design.

**Two parts are made to be swapped.** `LOOKS` picks the materials (`?look=stone` for a dungeon). The middle block of section 3 is the planner: put another one there and the walls, light, collisions and tests follow. `dungeon.md` has a planner with rooms, a start, a locked goal and a key.

## 1. References

- Search for the kind of place and look at real photographs, not only descriptions (Wikimedia Commons has categories such as Corridors and Liminal spaces). Write down 4–6 traits: room proportions, light spacing, surface materials, what is worn, what is missing.
- Record real sizes: ceiling 2.4–3 m, door head 2.1 m, eye height 1.6 m, ceiling tile 0.6 m, light panel 0.6 × 1.2 m, baseboard 0.1 m.
- Design an original place from those traits: its own name, plan, palette and wallpaper or tile motif. Do not copy a known game level, film set or photograph.
- Pick three surface colors that differ in hue (walls, floor, ceiling). Bounced light will carry the floor color onto the ceiling.

## 2. Page shell

WebGL 2 with `EXT_color_buffer_float` is required. Say so on the page if it is missing.

```html
<canvas id="c" tabindex="0"></canvas>
<div id="menu"><h1>Your place</h1><button id="go" disabled>Warming up the lights</button><p>W A S D walk, mouse or drag to look, Shift run, C crouch, F flashlight, M mute, Esc pause</p></div>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#111;color:#eee;font:16px system-ui;user-select:none}
#c{position:fixed;inset:0;width:100%;height:100%;touch-action:none;outline:0}#menu{position:fixed;left:5vw;bottom:5vh}[hidden]{display:none!important}
button{min-height:48px;padding:0 24px;font:inherit}</style>
```

## 3. Floor plan

- One byte per 30 cm cell: open, full wall, opening or low wall. The same grid drives geometry, light, collisions and the walking test, so they can never disagree.
- **Carve, do not divide.** Putting walls on the edges of equal squares always reads as the same room again and again. Start with solid rock and carve paths out of it, in this order:
  1. **Long hallways** that run the whole map and meet themselves again. They give the long views.
  2. **Winding runs** of 4–9 bays that go straight until they hit something, joined with union-find until every bay is reached. Each run keeps one width, so a turn is also a change of width.
  3. **Strange rooms**, stamped over the maze but never over a long hallway. Deal them like cards: none twice until all are used.
  4. **Loops:** open some dead ends again, or the maze is only backtracking.
  5. **Connect and clean:** flood-fill with a body two cells wide, join every cut-off area with a low tunnel, and turn gaps too thin to stand in back into wall.
- **An opening has its own bottom and top**, in 15 cm steps. One cell type then makes doors, stepped arches, vaults, round holes, windows, slots and low beams.
- The grid wraps, so the place has no edge. For a place with an end, leave the outer cells solid.
- **Mix the scale.** Low, narrow stretches make the next hall feel huge. Vary the width of paths, the size of rooms and, with a lintel over open cells (`gap(0, U(2.1))`), the ceiling height.
- Pools (optional) are cells marked as water. They keep one dry cell to every wall, so a pool never blocks a way through.
- Lamps stay on a 3 m rhythm (cells 4–5 × 4–7 of each bay), and only where that patch is open. Narrow hallways must include it. They are steady (1), failing (2), dead (3) or missing (0). Narrow hallways gather light, so use fewer working lamps than in open rooms: uneven light is what gives the place its mood.

| `LAYOUT` | Does | Try |
|---|---|---|
| `halls` | Hallways across the whole map | 2–3; more makes a grid again |
| `run` | Shortest and longest winding run, in bays | `[4, 9]` maze, `[2, 4]` cramped |
| `narrow`, `wide` | Share of runs 1.2–1.8 m and 2.7 m wide; the rest are 2.1 m | 0.5 and 0.18; raise `wide` for a brighter, calmer place |
| `loops` | Dead ends opened again | 0.3; 0 is a cruel maze |
| `rooms` | Strange rooms | 6; above 9 the hallways lose their length |

**Choosing structures.** Study photographs of real corridors, stairwells, car parks, pools and offices after hours, then take the trait, not the picture. What tends to unsettle:

| Trait | Structure |
|---|---|
| Repetition with no end | Arches, ribs or closets every 1.5 m down one hallway |
| Something is hidden | Hallway that bends away, sways, or runs diagonally |
| Size is wrong | Doorways that shrink one by one; a hallway that closes in |
| Someone could be watching | Round holes, a slot at chest height, a courtyard with rows of windows |
| Made for people, no people | Empty cubicles, a car park without cars, a hotel corridor with no doors |
| No purpose | Columns too close together, boxes inside boxes, a path folded back on itself |

- **Add a room** as `{ n, m, f }`: its size in bays and a function from cell to `0`, `FULL`, `DOOR`, `gap(sill, head)` or `low(meters)`. It is turned and mirrored at random. Keep its outer ring open or make sure hallways can reach it; the connect step repairs the rest.
- See any room with `?room=3&view=room`: that number is always dealt first.
- **Draw the plan as a small picture** and look at several seeds before judging it from inside. Measure too: about 60–65% of the floor open, and hardly any spot with more than 2 m free on every side.
- **Moving layouts:** roll a new plan during a blackout, but copy the cells within 2.5 m of the player from the old one, sink the old walls and raise the new ones, then trace the light again. Ceiling height, room size and furniture should change too, not only the walls. If the patch around the player ends up cut off, roll again.
- **More storeys:** place stairs and shafts first and never carve them. Lock the wall lines beside them, and carve landings and a gallery around each opening. Only accept a step up when the head has room at the new height, or players get stuck in the ceiling.

```js
const $ = (i) => document.getElementById(i), Q = new URLSearchParams(location.search), preview = Q.has('preview');
const LOOKS = { office: { h: 2.7, lamp: [1, 0.975, 0.86], sheets: [1, 2, 3], wall: 0.6, floor: 1.2 }, stone: { h: 3.3, lamp: [1, 0.55, 0.22], sheets: [4, 5, 6], wall: 2.4, floor: 2.4, stone: 1 } }, STYLE = LOOKS[Q.get('look')] || LOOKS.office;
const K = 10, M = 16, N = K * M, C = 0.3, W = N * C, H = STYLE.h, HEAD = 2.1, STEP = 0.15, FULL = 1, OPENING = 2, LOW = 3;
let seed = +(Q.get('seed') || 90417);
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const mod = (v, n) => ((v % n) + n) % n, wrap = (v) => mod(v, N), cell = (x, z) => wrap(z) * N + wrap(x), pick = (n) => Math.floor(rnd() * n);
const map = new Uint8Array(N * N).fill(FULL), high = new Uint8Array(N * N), lamp = new Uint8Array(N * N), at = (x, z) => map[cell(x, z)];
const U = (m) => Math.round(m / STEP), TOP = U(H), gap = (sill, head) => OPENING | (Math.max(0, Math.min(7, sill)) + Math.min(TOP, head) * 8) << 8, DOOR = gap(0, U(HEAD)), low = (m) => LOW | U(m) << 8;
const arch = (d, half, spring = 1.2, crown = 2.55) => { if (d >= half) return FULL; const h = U(spring + (crown - spring) * Math.sqrt(1 - (d / half) ** 2)); return h >= TOP ? 0 : gap(0, h); };
const put = (x, z, t) => { const i = cell(x, z); map[i] = t & 255; high[i] = t >> 8; }, box = (x0, z0, x1, z1) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) put(x, z, 0); };
const passable = (i) => map[i] === 0 || (map[i] === OPENING && !(high[i] & 7) && high[i] >> 3 >= U(1.8));
const bay = (i, j) => mod(j, M) * M + mod(i, M), main = new Uint8Array(M * M), placed = []; let begin = null;
```

**The planner.** Anything that fills `map` with `put` can stand here.

```js
const LAYOUT = { halls: 3, run: [4, 9], narrow: 0.5, wide: 0.18, loops: 0.3, rooms: 6 };
const edge = (a, b, n, m) => Math.min(a, b, n * K - a, m * K - b), ROOMS = [
  { name: 'round room', n: 3, m: 3, f: (a, b) => { const x = a - 15, z = b - 15, r = Math.hypot(x, z); return r > 14.3 ? FULL : r > 10.6 ? 0 : r > 9.3 ? (Math.abs(x) < 2.1 && z < 0 ? DOOR : FULL) : 0; } },
  { name: 'closing in', n: 6, m: 1, f: (a, b) => (Math.abs(b - 5.5) < 4.6 - Math.floor(a / 9) * 0.5 ? 0 : FULL) },
  { name: 'diagonal', n: 5, m: 5, f: (a, b) => (Math.abs(a - b) < 5 ? 0 : FULL) },
  { name: 'bend', n: 4, m: 4, f: (a, b) => (Math.abs(Math.hypot(a, b) - 25) < 3.6 ? 0 : FULL) },
  { name: 'closets', n: 5, m: 2, f: (a, b) => (b > 7 && b < 13 ? 0 : b === 7 || b === 13 ? (a % 6 > 1 && a % 6 < 5 ? 0 : FULL) : a % 6 ? 0 : FULL) },
  { name: 'too many columns', n: 3, m: 4, f: (a, b) => (a % 5 === 2 && b % 5 === 2 ? FULL : 0) },
  { name: 'boxes in boxes', n: 5, m: 5, f: (a, b) => { const d = edge(a, b, 5, 5), k = Math.floor(d / 10); if (d % 10 < 9 && d % 10 > 1) return 0; return (k + (d % 10 > 5 ? 1 : 0)) % 2 ? (Math.abs(a - 25) < 3 && b < 25 ? 0 : FULL) : Math.abs(b - 25) < 3 && a > 25 ? 0 : FULL; } },
  { name: 'folded path', n: 4, m: 4, f: (a, b) => (b % 10 ? 0 : (Math.floor(b / 10) % 2 ? a < 36 : a > 4) ? FULL : 0) },
  { name: 'swaying', n: 6, m: 2, f: (a, b) => (Math.abs(b - 5 - Math.abs(mod(a + 10, 40) - 20) / 2) < 2.6 ? 0 : FULL) },
  { name: 'arcade', n: 7, m: 1, f: (a, b) => (a % 5 ? 0 : arch(Math.abs(b - 5), 5)) },
  { name: 'vault', n: 7, m: 1, f: (a, b) => arch(Math.abs(b - 5), 5, 1.3, 2.95) },
  { name: 'crypt', n: 4, m: 4, f: (a, b) => { const p = a % 10, q = b % 10; return p < 2 && q < 2 ? FULL : p < 2 ? arch(Math.abs(q - 5.5), 4.6) : q < 2 ? arch(Math.abs(p - 5.5), 4.6) : 0; } },
  { name: 'round holes', n: 6, m: 2, f: (a, b) => { const d = Math.abs(a % 7 - 3), r = 0.95 * Math.sqrt(1 - Math.min(1, d / 3) ** 2); return b !== 10 ? 0 : d > 2 ? FULL : gap(U(1.35 - r), U(1.35 + r)); } },
  { name: 'slot', n: 6, m: 2, f: (a, b) => (b !== 10 ? 0 : a < 4 || a > 56 ? FULL : gap(U(1.05), U(1.65))) },
  { name: 'courtyard', n: 4, m: 4, f: (a, b) => { const t = Math.min(a, 40 - a) === 9 ? b : a; return edge(a, b, 4, 4) !== 9 ? 0 : a === 9 && Math.abs(b - 20) < 2.5 ? DOOR : t > 11 && t < 29 && (t % 4 === 1 || t % 4 === 2) ? gap(U(0.9), U(2)) : FULL; } },
  { name: 'hotel', n: 7, m: 1, f: (a, b) => (b > 2 && b < 8 ? 0 : (b === 2 && a % 8 > 1 && a % 8 < 5) || (b === 8 && a % 8 > 4) ? DOOR : FULL) },
  { name: 'car park', n: 4, m: 3, f: (a, b) => { const p = a % 10, q = b % 10; return p < 2 && q < 2 ? FULL : p < 2 ? gap(0, U(2.25)) : b === 10 && a % 20 > 4 ? low(1.05) : 0; } },
  { name: 'cubicles', n: 4, m: 3, f: (a, b) => (a > 3 && a < 37 && (b % 10 === 0 || (a % 5 === 0 && b % 10 < 5)) ? low(1.35) : 0) },
  { name: 'shrinking doors', n: 6, m: 1, f: (a, b) => (a % 6 ? 0 : Math.abs(b - 4.5) < 4.7 - a * 0.057 ? gap(0, Math.max(U(1.85), Math.round(TOP - a * 0.117))) : FULL) }
];
{
  const par = Array.from({ length: M * M }, (_, i) => i), root = (i) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; }, deg = new Uint8Array(M * M), frames = [];
  const step = (i, j, v, w, door) => {
    const [lo, hi] = w === 2 ? [1, 9] : w === 1 ? [2, 8] : v ? [3, 8] : [3, 6], [i0, j0] = v ? [i - 1, j] : [i, j - 1]; v ? box(i0 * K + 3, j * K + lo, i * K + 7, j * K + hi) : box(i * K + lo, j0 * K + 3, i * K + hi, j * K + 7);
    if (door) frames.push([i, j, v, lo, hi]); par[root(bay(i, j))] = root(bay(i0, j0)); deg[bay(i, j)]++; deg[bay(i0, j0)]++;
  };
  const taken = [[], []], width = () => { const r = rnd(); return r < LAYOUT.narrow ? 0 : r > 1 - LAYOUT.wide ? 2 : 1; };
  for (let q = 0, made = 0; q < 200 && made < LAYOUT.halls; q++) { const v = made % 2, p = pick(M), w = width(); if (taken[v].some((t) => Math.min(mod(t - p, M), mod(p - t, M)) < 5)) continue; taken[v].push(p); made++; for (let k = 0; k < M; k++) { const [i, j] = v ? [k, p] : [p, k]; main[bay(i, j)] = 1; step(i, j, v, w, false); } }
  const run = (i, j, len) => { const v = pick(2), back = rnd() < 0.5, w = width(); let door = rnd() < 0.4; for (let k = 0; k < len; k++) { const d = back ? -1 : 1, [a, b] = v ? [i + d, j] : [i, j + d]; if (root(bay(i, j)) === root(bay(a, b))) return; step(back ? i : a, back ? j : b, v, w, door); door = false; i = a; j = b; } };
  for (let q = 0; q < 300; q++) run(pick(M), pick(M), LAYOUT.run[0] + pick(LAYOUT.run[1] - LAYOUT.run[0] + 1));
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) for (let q = 0; q < 4; q++) run(i, j, 1);
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) if (deg[bay(i, j)] === 1 && rnd() < LAYOUT.loops) step(i, j, pick(2), rnd() < 0.7 ? 0 : 1, true);
  for (const [i, j, v, lo, hi] of frames) for (let q = lo; q <= hi; q++) put(v ? i * K : i * K + q, v ? j * K + q : j * K, hi - lo < 5 || (q > 3 && q < 8) ? DOOR : FULL);
  const deck = ROOMS.map((_, i) => i); for (let i = deck.length - 1; i > 0; i--) { const q = pick(i + 1); [deck[i], deck[q]] = [deck[q], deck[i]]; } if (ROOMS[+Q.get('room')] && Q.has('room')) deck.push(+Q.get('room'));
  for (let q = 0, made = 0; q < 1500 && made < LAYOUT.rooms && deck.length; q++) {
    const k = deck[deck.length - 1], r = ROOMS[k], flip = rnd() < 0.5, mirror = rnd() < 0.5, [nx, nz] = flip ? [r.m, r.n] : [r.n, r.m], i0 = pick(M), j0 = pick(M), mine = []; for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) mine.push(bay(i0 + a, j0 + b));
    if (mine.some((b) => main[b])) { if (q % 100 === 99) deck.unshift(deck.pop()); continue; }
    deck.pop(); made++; for (const b of mine) main[b] = 2; const x0 = i0 * K, z0 = j0 * K, ex = nx * K, ez = nz * K; placed.push({ k, x: (i0 + nx / 2) * K * C, z: (j0 + nz / 2) * K * C, w: ex * C, d: ez * C });
    for (let b = 1; b < ez; b++) for (let a = 1; a < ex; a++) { const u = flip ? b : a; put(x0 + a, z0 + b, r.f(mirror ? r.n * K - u : u, flip ? a : b)); }
    const port = (x, z, dx, dz) => { if (at(x, z) || at(x + dz, z + dx)) return; const line = []; for (let s = 1; s < 16; s++) { const c = [-1, 0, 1, 2].map((o) => [x + dx * s + dz * o, z + dz * s + dx * o]); if (c.every(([a, b]) => !at(a, b))) { for (const [a, b] of line) put(a, b, 0); return; } line.push(...c); } };
    for (let a = 0; a < nx; a++) { port(x0 + a * K + 5, z0, 0, 1); port(x0 + a * K + 5, z0 + ez, 0, -1); } for (let b = 0; b < nz; b++) { port(x0, z0 + b * K + 5, 1, 0); port(x0 + ex, z0 + b * K + 5, -1, 0); }
  }
}
```

**The finish.** It connects whatever the planner left cut off, hangs the lamps and fills the pools. A planner sets `main` to 3 for a bay whose lamp must always work, 1 for a well-lit one. Keep it for every plan.

```js
{
  const go = (i, a, b) => cell(i % N + a, Math.floor(i / N) + b), four = [[1, 0], [-1, 0], [0, 1], [0, -1]], body = [[0, 0], [1, 0], [0, 1], [1, 1]], room = (i) => body.every(([a, b]) => passable(go(i, a, b)));
  for (let round = 0; round < 80; round++) {
    const mark = new Int32Array(N * N), list = []; for (let i = 0; i < N * N; i++) if (!mark[i] && room(i)) { const q = [i]; mark[i] = list.length + 1; for (const h of q) for (const [a, b] of four) { const c = go(h, a, b); if (!mark[c] && room(c)) { mark[c] = mark[i]; q.push(c); } } list.push(q); }
    if (list.length > 1 && round < 79) { list.sort((a, b) => a.length - b.length); const q = list[0], own = mark[q[0]], from = new Map(q.map((i) => [i, i])); let end = -1; for (const h of q) { for (const [a, b] of four) { const c = go(h, a, b); if (from.has(c)) continue; from.set(c, h); if (mark[c] && mark[c] !== own) { end = c; break; } q.push(c); } if (end >= 0) break; } for (let i = end; ; i = from.get(i)) { for (let b = -1; b < 3; b++) for (let a = -1; a < 3; a++) { const c = go(i, a, b); if (!passable(c)) put(c % N, Math.floor(c / N), DOOR); } if (from.get(i) === i) break; } continue; }
    const good = new Uint8Array(N * N); for (const q of list) for (const i of q) for (const [a, b] of body) good[go(i, a, b)] = 1; for (let i = 0; i < N * N; i++) if (passable(i) && !good[i]) map[i] = FULL; break;
  }
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const r = rnd(), t = main[bay(i, j)] === 3 ? 1 : r < (main[bay(i, j)] ? 0.42 : 0.34) ? 1 : r < 0.52 ? 2 : r < 0.88 ? 3 : 0, spot = []; for (let b = 4; b < 8; b++) for (let a = 4; a < 6; a++) spot.push(cell(i * K + a, j * K + b)); if (t && spot.every((c) => !map[c])) for (const c of spot) lamp[c] = t;
  }
}
const SHARE = +(Q.get('water') || 0), pool = new Uint8Array(N * N);
if (SHARE > 0) {
  const flooded = (x, z) => { const h = Math.sin(Math.floor(wrap(x) / K) * 127.1 + Math.floor(wrap(z) / K) * 311.7) * 43758.5453; return h - Math.floor(h) < SHARE; };
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { let ok = 1; for (const b of [-1, 0, 1]) for (const a of [-1, 0, 1]) if (at(x + a, z + b) || !flooded(x + a, z + b)) ok = 0; pool[z * N + x] = ok; }
}
```

## 4. Shapes

- Emit a face only where solid meets open space, then merge runs of equal faces into long strips.
- Add the trim the eye expects: a baseboard standing 12 mm proud and a 2 cm ceiling angle. Without them the walls look like paper.
- Each vertex is position, facing (0 +x, 1 −x, 2 +z, 3 −z, 4 up, 5 down) and material. UVs come from world position, so nothing stretches.
- Floor and ceiling are two large quads that follow the camera. The ceiling grid and light panels are drawn in the shader.
- Props (outlets, signs, vents) are a few quads added the same way with a new material number.

```js
const V = [], quad = (a, b, c, d, n, m) => { for (const p of [a, b, c, a, c, d]) V.push(...p, n, m); };
const spans = (x, z) => { const i = cell(x, z), t = map[i], h = high[i]; return t === FULL ? [[0, H]] : t === OPENING ? [[0, (h & 7) * STEP], [(h >> 3) * STEP, H]].filter((q) => q[1] - q[0] > 1e-6) : t === LOW ? [[0, h * STEP]] : []; };
const minus = (S, O) => { for (const o of O) S = S.flatMap((s) => cut(s, o)); return S; };
const cut = (s, o) => { const r = []; if (o[0] > s[0]) r.push([s[0], Math.min(s[1], o[0])]); if (o[1] < s[1]) r.push([Math.max(s[0], o[1]), s[1]]); return r.filter((q) => q[1] - q[0] > 1e-6); };
[[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dz], n) => {
  const P = (l, s, y, o) => { const f = (l + (dx + dz > 0 ? 1 : 0)) * C + (dx + dz) * o; return dx ? [f, y, s] : [s, y, f]; };
  for (let l = 0; l < N; l++) {
    const live = new Map();
    for (let s = 0; s <= N; s++) {
      const x = dx ? l : s, z = dx ? s : l, now = new Set((s < N ? minus(spans(x, z), spans(x + dx, z + dz)) : []).map(String));
      for (const [k, s0] of [...live]) if (!now.has(k)) {
        live.delete(k); const [y0, y1] = k.split(',').map(Number), a = s0 * C, b = s * C;
        const strip = (m, o, u0, u1) => quad(P(l, a - o, u0, o), P(l, b + o, u0, o), P(l, b + o, u1, o), P(l, a - o, u1, o), n, m), ledge = (m, y, o) => quad(P(l, a - o, y, 0), P(l, b + o, y, 0), P(l, b + o, y, o), P(l, a - o, y, o), n, m);
        strip(0, 0, y0, y1);
        if (y0 === 0 && !STYLE.stone) { strip(1, 0.012, 0, 0.1); ledge(1, 0.1, 0.012); }
        if (y1 === H && !STYLE.stone) { strip(2, 0.02, H - 0.022, H); ledge(2, H - 0.022, 0.02); }
      }
      for (const k of now) if (!live.has(k)) live.set(k, s);
    }
  }
});
for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { const t = at(x, z), h = high[cell(x, z)], a = x * C, b = z * C, cap = (y, n, m) => quad([a, y, b], [a + C, y, b], [a + C, y, b + C], [a, y, b + C], n, m); if (t === LOW) cap(h * STEP, 4, 3); if (t === OPENING && h >> 3 < TOP) cap((h >> 3) * STEP, 5, 0); if (t === OPENING && h & 7) cap((h & 7) * STEP, 4, 3); }
```

## 5. WebGL plumbing

```js
const cv = $('c'), gl = cv.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
const stop = (m) => { $('go').textContent = m; throw new Error(m); };
if (!gl || !gl.getExtension('EXT_color_buffer_float')) stop('This page needs WebGL 2 with float textures');
const HDR = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
const int N=${N};const float C=${C},W=${W.toFixed(2)},H=${H},STEP=${STEP},PI=3.14159265;
`, FSQ = HDR + 'out vec2 v;void main(){v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(v*2.-1.,0,1);}';
const prog = (vs, fs) => {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) stop('A shader failed to build');
  const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } return { p, u };
};
const tex = (w, h, int, type, data, filt, edge, mip) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, int, w, h, 0, gl.RGBA, type, data); for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : filt], [gl.TEXTURE_MAG_FILTER, filt], [gl.TEXTURE_WRAP_S, edge], [gl.TEXTURE_WRAP_T, edge]]) gl.texParameteri(gl.TEXTURE_2D, k, x); return t; };
const fbo = (t) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
const bind = (p, name, unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(p.u[name], unit); };
const blank = gl.createVertexArray(), full = () => { gl.bindVertexArray(blank); gl.drawArrays(gl.TRIANGLES, 0, 3); };
const mesh = (a) => { const o = gl.createVertexArray(); gl.bindVertexArray(o); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12); return o; };
const cells = new Uint8Array(N * N * 4); for (let i = 0; i < N * N; i++) cells.set([map[i], lamp[i], pool[i], high[i]], i * 4);
const tMap = tex(N, N, gl.RGBA8, gl.UNSIGNED_BYTE, cells, gl.NEAREST, gl.REPEAT);
```

## 6. Textures

- Each sheet is a small shader run once into a mipmapped texture: RGB is **linear** color, alpha is height. Every noise lookup wraps at the sheet edge, so sheets tile exactly.
- **Loop carpet:** scattered points, one loop each, with its own shade and a few odd-colored loops. **Printed paper:** pinstripes and a motif drawn with distance functions. **Mineral tile:** noise cut at thresholds for pits and cracks. **Stone blocks:** one random number per block for its shade and height, with noise bending the joints.
- **Wear comes from world position, never from the sheet.** Low-frequency noise places damp, stains and worn paths in the scene shader, so repeats are hidden.
- Use the height as emboss: compare it with a neighbor along the light direction. It fades with the mipmaps, so it never shimmers.
- Keep every albedo below 0.8 and the floor well below the walls.

```js
const PAINT = HDR + `in vec2 v;uniform int uKind;out vec4 o;
float h2(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float cell(vec2 i,float P,float s){return h2(mod(i,P)+s*17.3);}
float vn(vec2 u,float P,float s){vec2 p=u*P,i=floor(p),f=p-i;f=f*f*(3.-2.*f);return mix(mix(cell(i,P,s),cell(i+vec2(1,0),P,s),f.x),mix(cell(i+vec2(0,1),P,s),cell(i+1.,P,s),f.x),f.y);}
float fb(vec2 u,float P,float s){float a=0.,k=.5;for(int i=0;i<5;i++){a+=k*vn(u,P,s+float(i));P*=2.;k*=.5;}return a/.97;}
float ln(float d,float w){return 1.-smoothstep(w*.6,w,abs(d));}
void main(){
 if(uKind==0){o=vec4(fb(v,4.,1.),fb(v,4.,9.),fb(v,8.,21.),fb(v,16.,33.));return;}
 if(uKind==1){float best=9.,id=0.;vec2 g=v*200.,c0=floor(g);for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 c=c0+vec2(i,j),k=mod(c,200.);float d=length(g-c-.5-.7*(vec2(h2(k),h2(k+71.))-.5));if(d<best){best=d;id=h2(k+13.);}}
  float h=.75*(1.-smoothstep(0.,.85,best))+.25*vn(v,512.,3.);vec3 c=mix(vec3(.105,.028,.034),vec3(.150,.045,.048),id);c=mix(c,vec3(.17,.10,.085),step(.95,id));o=vec4(c*(.55+.65*h)*(.88+.24*fb(v,6.,5.)),h);return;}
 if(uKind==2){vec2 u=v*vec2(4.,2.);vec2 f=vec2(fract(u.x)-.5,fract(u.y+.5*mod(floor(u.x),2.)));vec3 c=mix(vec3(.475,.625,.54),vec3(.56,.705,.61),smoothstep(.47,.45,abs(f.x)));
  float ink=max(ln(abs(f.x)-.43,.012),ln(abs(f.x)-.39,.006));vec2 m=vec2(f.x*.5,f.y-.38);float r=length(m),a=atan(m.x,m.y);
  for(int i=1;i<=3;i++)ink=max(ink,step(abs(a),1.15)*ln(r-.045*float(i)-.02,.0055));ink=max(ink,1.-smoothstep(.011,.015,length(m-vec2(0,.205))));ink=max(ink,1.-smoothstep(.014,.018,length(m*vec2(1,.5)+vec2(0,.05))));
  float n=vn(v,256.,2.)*.5+vn(v,512.,4.)*.5;c=mix(c,vec3(.27,.42,.365),ink*(.6+.35*fb(v,16.,7.)));o=vec4(c*(.90+.1*n+.1*fb(v,5.,8.)),.5+.3*n+.2*ink);return;}
 if(uKind>3){vec2 u=v*(uKind==4?vec2(4.):vec2(4.,8.));if(uKind==5)u.x+=.5*mod(floor(u.y),2.);vec2 i=floor(u),f=abs(fract(u)-.5);float P=uKind==4?4.:8.,id=h2(vec2(mod(i.x,4.),mod(i.y,P))+float(uKind)),n=fb(v,16.,3.),m=fb(v,64.,7.),e=max(f.x,f.y)+.05*(n-.5),j=uKind==6?0.:smoothstep(.43,.49,e);float hh=(.55+.45*id)*(1.-j)+.35*(m-.5)+.4*(n-.5);vec3 c=mix(vec3(.17,.155,.135),vec3(.25,.225,.19),id)*(.55+.9*n)*(.8+.4*m)*(1.-.6*j);if(uKind==4)c*=.75;if(uKind==6)c*=.55+.8*fb(v,6.,19.);o=vec4(c,clamp(hh,0.,1.));return;}
 float p=fb(v,40.,3.),s=fb(v+.03*fb(v,8.,2.),14.,6.),pit=clamp(smoothstep(.70,.80,vn(v,130.,5.))*.8+smoothstep(.045,0.,abs(s-.5))*smoothstep(.45,.62,p)*.9,0.,1.);
 o=vec4(vec3(.83,.81,.74)*(.93+.12*p)*(1.-.55*pit),1.-pit);}`;
const pPaint = prog(FSQ, PAINT), aniso = gl.getExtension('EXT_texture_filter_anisotropic');
const sheets = [0, ...STYLE.sheets].map((k, n) => {
  const s = n ? 1024 : 256;
  const t = tex(s, s, gl.RGBA8, gl.UNSIGNED_BYTE, null, gl.LINEAR, gl.REPEAT, true); fbo(t); gl.viewport(0, 0, s, s); gl.useProgram(pPaint.p); gl.uniform1i(pPaint.u.uKind, k); full();
  gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8); return t;
});
```

## 7. Light

- One float atlas holds the whole place: floor and ceiling at 15 cm, then four wall directions × eight heights at 30 cm.
- Channels: R direct light from steady panels, G bounced light, B failing panels (kept apart so they can flicker for free), A valid. Dividing by A when sampling stops light leaking through walls. Try several heights inside each wall texel before calling it empty, or thin strips above arches and under windows turn black.
- Each pass samples nearby panels as **areas** (soft shadows) with a blocking test through the grid, and gathers 10 bounce rays from the previous pass.
- The first 7 passes replace the result so bounces can spread; the rest average. 56 passes are enough. Draw in strips so a slow GPU never freezes the page.
- Light color stays constant and the bounce gets a tint, so three numbers per texel are enough.

```js
const LOOK = `uniform sampler2D uMap,uLM;const vec3 LAMP=vec3(${STYLE.lamp.map((q) => q.toFixed(3))});const float WS=${STYLE.wall.toFixed(2)},FS=${STYLE.floor.toFixed(2)};const bool STONE=${!!STYLE.stone};
int wi(int v){return((v%N)+N)%N;}
ivec4 cellAt(ivec2 c){return ivec4(texelFetch(uMap,ivec2(wi(c.x),wi(c.y)),0)*255.+.5);}
float sill(ivec4 k){return float(k.x==2?k.a&7:k.x==3?k.a:0)*STEP;}
float head(ivec4 k){return k.x==2?float(k.a>>3)*STEP:H;}
bool solid(ivec4 k,float y){return k.x==1||(k.x>1&&(y<sill(k)||y>head(k)));}
vec4 flatLight(vec2 p,bool up){vec2 q=p/(C*.5)-.5;ivec2 b=ivec2(floor(q));vec2 f=q-vec2(b);vec4 s=vec4(0);for(int j=0;j<2;j++)for(int i=0;i<2;i++){ivec2 c=((b+ivec2(i,j))%(2*N)+2*N)%(2*N);s+=texelFetch(uLM,c+ivec2(up?0:2*N,0),0)*(i==0?1.-f.x:f.x)*(j==0?1.-f.y:f.y);}return s.a>.001?s/s.a:vec4(0);}
vec3 dirOf(int n){return n==0?vec3(1,0,0):n==1?vec3(-1,0,0):n==2?vec3(0,0,1):n==3?vec3(0,0,-1):vec3(0,n==4?1:-1,0);}
vec4 wallLight(vec3 p,int n){vec2 q=(p+dirOf(n)*.12).xz/C;float al=(n<2?q.y:q.x)-.5,h=clamp(p.y/H*8.-.5,0.,7.),a0=floor(al),h0=min(floor(h),6.);vec4 s=vec4(0);
 for(int j=0;j<2;j++)for(int i=0;i<2;i++){ivec2 c=n<2?ivec2(int(floor(q.x)),int(a0)+i):ivec2(int(a0)+i,int(floor(q.y)));float fa=al-a0,fh=h-h0;s+=texelFetch(uLM,ivec2(wi(c.x)+n*N,wi(c.y)+(2+int(h0)+j)*N),0)*((i==0?1.-fa:fa)*(j==0?1.-fh:fh)+1e-4);}return s.a>1e-5?s/s.a:vec4(0);}
`;
const TRACE = `uint rs;
float R(){rs=rs*747796405u+2891336453u;uint x=((rs>>((rs>>28u)+4u))^rs)*277803737u;return float((x>>22u)^x)/4294967296.;}
struct Hit{float t;int n;vec3 p;ivec2 c;};
Hit trace(vec3 a,vec3 d){Hit h;d+=vec3(equal(d,vec3(0)))*1e-6;ivec2 c=ivec2(floor(a.xz/C)),st=ivec2(sign(d.xz));vec2 inv=abs(C/d.xz),tm=((vec2(c)+max(vec2(st),0.))*C-a.xz)/d.xz;float ty=((d.y>0.?H:0.)-a.y)/d.y,t=0.;int ax=-1;
 for(int i=0;i<110;i++){ivec4 k=cellAt(c);float t1=min(min(tm.x,tm.y),ty),ya=a.y+d.y*t,yb=a.y+d.y*t1;
  if(k.x>0){if(ax>=0&&solid(k,ya)){h.t=t;h.n=ax==0?(st.x>0?1:0):(st.y>0?3:2);h.p=a+d*t;h.c=c;return h;}
   float lo=sill(k),hi=head(k);bool up=yb>hi&&ya<=hi&&hi<H;if(up||(lo>0.&&yb<lo&&ya>=lo)){h.t=((up?hi:lo)-a.y)/d.y;h.n=up?5:4;h.p=a+d*h.t;h.c=ivec2(-9999);return h;}}
  if(ty<=t1){h.t=ty;h.n=d.y>0.?5:4;h.p=a+d*ty;h.c=c;return h;}
  t=t1;if(tm.x<tm.y){c.x+=st.x;tm.x+=inv.x;ax=0;}else{c.y+=st.y;tm.y+=inv.y;ax=1;}}h.t=1e3;h.n=-1;return h;}
`;
const BAKE = HDR + LOOK + TRACE + `uniform int uPass;uniform float uMix;out vec4 o;
void main(){ivec2 f=ivec2(gl_FragCoord.xy);rs=uint(f.x)*1973u+uint(f.y)*9277u+uint(uPass)*26699u+7u;R();R();vec3 p,n;
 if(f.y<2*N){bool up=f.x<2*N;ivec2 q=up?f:f-ivec2(2*N,0);ivec4 k=cellAt(q/2);if(k.x==1){o=vec4(0);return;}p=vec3((float(q.x)+R())*C*.5,up?sill(k)+.004:head(k)-.004,(float(q.y)+R())*C*.5);n=vec3(0,up?1:-1,0);}
 else{int k=f.x/N,s=f.y/N-2;ivec2 q=f%N;n=dirOf(k);ivec2 dd=ivec2(n.xz);float ym=0.;bool ok=false;int j0=int(R()*3.99);for(int i=0;i<4&&!ok;i++){ym=(float(s)+.125+.25*float((j0+i)%4))*H/8.;ok=!solid(cellAt(q),ym)&&solid(cellAt(q-dd),ym);}if(!ok){o=vec4(0);return;}
  vec2 c=(vec2(q)+.5)*C-vec2(dd)*(C*.5-.004)+vec2(dd.y,dd.x)*(R()-.5)*C;p=vec3(c.x,ym,c.y);}
 vec3 acc=vec3(0);ivec2 bay=ivec2(floor(p.xz/(C*10.)));const float L=15.;
 if(n.y>-.5)for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){ivec2 b=(bay+ivec2(i,j))*10;int g=cellAt(b+4).y;if((g!=1&&g!=2)||cellAt(b+4).x>0)continue;
  vec3 d=vec3((float(b.x)+4.+2.*R())*C,H-.0005,(float(b.y)+4.+4.*R())*C)-p;float r=length(d);d/=r;float cs=dot(n,d);if(cs<=0.||d.y<=0.||trace(p,d).t<r-.02)continue;float e=L*cs*d.y*8.*C*C/(PI*max(r*r,.02));if(g==1)acc.r+=e;else acc.b+=e;}
 vec3 t=abs(n.y)>.5?vec3(1,0,0):vec3(0,1,0),b=cross(n,t);
 for(int i=0;i<10;i++){float u=(float(i)+R())/10.,a=2.*PI*R(),r=sqrt(u);Hit h=trace(p,t*cos(a)*r+b*sin(a)*r+n*sqrt(1.-u));if(h.n<0)continue;
  if(h.n==5&&h.c.x>-9000){int g=cellAt(h.c).y;if(g==1||g==2){ivec2 q=abs(ivec2(floor(h.p.xz/(C*10.)))-bay);if(max(q.x,q.y)>2){if(g==1)acc.r+=L/10.;else acc.b+=L/10.;}continue;}}
  vec4 m=h.n<4?wallLight(h.p,h.n):flatLight(h.p.xz,h.n==4);acc+=vec3(0,m.r+m.g,m.b)*(h.n<4?.62:h.n==5?.76:.2)/10.;}
 o=vec4(mix(texelFetch(uLM,f,0).rgb,min(acc,vec3(30)),uMix),1);}`;
const pBake = prog(FSQ, BAKE), AW = N * 4, AH = N * 10, PASSES = 56, WARM = 7, STRIPS = 5; let pass = 0, strip = 0, cur = 0;
const lm = [0, 1].map(() => { const t = tex(AW, AH, gl.RGBA16F, gl.HALF_FLOAT, null, gl.NEAREST, gl.CLAMP_TO_EDGE), f = fbo(t); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { t, f }; });
const bakeStep = () => {
  gl.bindFramebuffer(gl.FRAMEBUFFER, lm[1 - cur].f); gl.viewport(0, 0, AW, AH); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, strip * AH / STRIPS, AW, AH / STRIPS); gl.disable(gl.DEPTH_TEST); gl.useProgram(pBake.p);
  bind(pBake, 'uMap', 0, tMap); bind(pBake, 'uLM', 1, lm[cur].t); gl.uniform1i(pBake.u.uPass, pass); gl.uniform1f(pBake.u.uMix, pass < WARM ? 1 : 1 / (pass - WARM + 1)); full(); gl.disable(gl.SCISSOR_TEST);
  if (++strip === STRIPS) { strip = 0; cur = 1 - cur; pass++; }
};
```

## 8. Live ray tracing (optional)

Baked light is the default: fast, and enough for a still place. Turn live rays on when the user asks for ray tracing, when lamps, walls or the flashlight must cast moving shadows, or when you want mist with light in it. Start with `medium`. `high` drops below 60 frames per second on many laptops, so keep it for still pictures or strong graphics cards. Set the default preset in `LIVE`, or try one with `?rays=low`, `medium` or `high`.

**How it works:** the page draws distance and facing into a small buffer. Every pixel of it then traces lamp shadows, bounces, the flashlight and the mist. The result is blended with the last frames, smoothed, and joined to the full picture. The atlas from section 7 stays: it tells a bounce ray how bright the surface it hits is, so one ray carries many bounces.

| Setting | Does | low | medium | high |
|---|---|---|---|---|
| `div` | Ray buffer is 1/n of the screen's width and height | 3 | 2 | 2 |
| `bounces` | Bounce rays per pixel | 1 | 2 | 4 |
| `far` | Extra rays to random lamps further off | 1 | 1 | 3 |
| `steps` | Mist steps, each with a flashlight shadow ray. 0 = no mist | 0 | 8 | 12 |
| `fog` | Mist thickness | – | 0.25 | 0.25 |
| `keep` | Frames blended together | 32 | 28 | 20 |
| `clean` | Smoothing passes, each reaching wider | 4 | 4 | 3 |

Each setting also works in the address, so you can compare without editing: `?rays=medium&keep=12&fog=0.6`.

**Tuning, by what you see**

| You see | Change |
|---|---|
| Crawling grain | Raise `keep`, then `bounces`, then `clean` |
| Shadows or flashlight trailing behind | Lower `keep`. The flashlight already blends faster (`.22`) |
| Bright specks | Lower the limits on single samples (`12.` for lamps, `4.` for bounces) |
| Soft, blotchy contact shadows | Lower `clean`, or `div` to 1 |
| Light bleeding past an edge | Tighten the distance tolerance (`.03+dist*.03`) in `JOIN` |
| Mist in visible slices | Raise `steps`, never the blur |
| Everything milky | Lower `fog`; bright rooms need far less than dark ones (0.6 suits a dim place). Mist should hide the end of a hall, not the next wall |
| Below 60 frames per second | Cap `scale` at 1.2, then `div` 3, then `steps`, then `bounces` 1 |

- **Moving lamps or walls:** change `cells`, upload `tMap` again with `texSubImage2D`, and set `pass = strip = 0` while still drawing. Shadows are right on the next frame, and the bounced light follows as the bake steps run again, so also call `bakeStep()` in the frame loop after loading. Rebuild the wall mesh too.
- **Flicker is free:** steady, bounced, failing and flashlight light stay in separate channels and are multiplied by their power only when drawn. Never put power into the traced result, or the blending smears the flicker.
- **Trace only what shows:** skip a reflection ray when it adds under 4%, or beyond about 20 m.

```js
const LIVE = { low: { div: 3, bounces: 1, far: 1, steps: 0, fog: 0, keep: 32, clean: 4 }, medium: { div: 2, bounces: 2, far: 1, steps: 8, fog: 0.25, keep: 28, clean: 4 }, high: { div: 2, bounces: 4, far: 3, steps: 12, fog: 0.25, keep: 20, clean: 3 } }[Q.get('rays') || 'off'];
if (LIVE) for (const k in LIVE) if (Q.get(k)) LIVE[k] = Math.max(k === 'steps' || k === 'fog' || k === 'clean' ? 0 : 1, +Q.get(k) || 0);
const SCENE_V = HDR + `layout(location=0)in vec3 aP;layout(location=1)in vec2 aM;uniform vec3 uCam,uRight,uUp,uFwd;uniform vec2 uOff,uTan;out vec3 vP,vR;flat out ivec2 vM;
void main(){vP=aP;vM=ivec2(aM+.5);vR=aP+vec3(uOff.x,0,uOff.y)-uCam;float z=dot(vR,uFwd);const float n=.04,f=140.;gl_Position=vec4(dot(vR,uRight)/uTan.x,dot(vR,uUp)/uTan.y,(f+n)/(f-n)*z-2.*f*n/(f-n),z);}`;
const JOIN = LIVE ? `const bool LIVE=true;uniform sampler2D uLight,uMeta,uMist;vec4 mist;
vec4 surface(int n,float dist,vec3 p){vec2 q=gl_FragCoord.xy/float(${LIVE.div | 0})-.5,fr=fract(q);ivec2 b=ivec2(floor(q)),sz=textureSize(uMeta,0)-1;vec4 s=vec4(0),m0=vec4(0);float sw=0.,mw=0.;
 for(int i=0;i<4;i++){ivec2 k=ivec2(i&1,i>>1),c=clamp(b+k,ivec2(0),sz);vec4 m=texelFetch(uMeta,c,0);float w=((k.x==1?fr.x:1.-fr.x)*(k.y==1?fr.y:1.-fr.y)+.01)*exp(-abs(m.x-dist)/(.03+dist*.03));m0+=texelFetch(uMist,c,0)*(w+1e-5);mw+=w+1e-5;if(int(m.y)==n){s+=texelFetch(uLight,c,0)*w;sw+=w;}}
 mist=m0/mw;if(sw>.004)return s/sw;vec4 a=n<4?wallLight(p,n):flatLight(p.xz,n==4);return vec4(a.rgb,0);}
` : `const bool LIVE=false;vec4 mist=vec4(0,0,0,1);vec4 surface(int n,float dist,vec3 p){vec4 a=n<4?wallLight(p,n):flatLight(p.xz,n==4);return vec4(a.rgb,0);}
`;
const setView = (u, c) => { gl.uniform3fv(u.uCam, c.cam); gl.uniform3fv(u.uRight, c.right); gl.uniform3fv(u.uUp, c.up); gl.uniform3fv(u.uFwd, c.fwd); gl.uniform2fv(u.uTan, c.tan); };
let castRays, forget = () => {};
if (LIVE) {
  const GBUF = HDR + 'in vec3 vP,vR;flat in ivec2 vM;out vec4 o;void main(){o=vec4(length(vR),float(vM.x),0,1);}';
  const RAYS = HDR + LOOK + TRACE + `in vec2 v;uniform sampler2D uG,uPL,uPM,uPF,uNoise;uniform vec3 uCam,uRight,uUp,uFwd,uTor,pCam,pRight,pUp,pFwd;uniform vec2 uTan;uniform vec4 uPow;uniform float uTime,uKeep;uniform int uPass;
layout(location=0)out vec4 oL;layout(location=1)out vec4 oM;layout(location=2)out vec4 oF;const int STEPS=${LIVE.steps | 0},BOUNCES=${LIVE.bounces | 0},FAR=${LIVE.far | 0};const float FOG=${(+LIVE.fog).toFixed(3)},KEEP=${(+LIVE.keep).toFixed(1)};
float low(float y){return exp(-y*y*2.6);}
float beam(vec3 d){float c=dot(d,uFwd);return smoothstep(.86,.985,c)*.55+smoothstep(.965,.992,c);}
bool sees(vec3 p,vec3 q){vec3 d=q-p;float r=length(d);return trace(p,d/r).t>r-.03;}
float torch(vec3 p,vec3 n){if(uPow.z<=0.)return 0.;vec3 d=p-uTor;float r=length(d);d/=r;float e=beam(d)*max(dot(-d,n),0.)*9./(1.+r*r*.55);return e>.002&&sees(p,uTor+vec3(R(),R(),R())*.04-.02)?e:0.;}
vec2 lamps(vec3 p,vec3 n,ivec2 b,float gain){ivec4 k=cellAt(b+4);if((k.y!=1&&k.y!=2)||k.x>0)return vec2(0);vec3 d=vec3((float(b.x)+4.+2.*R())*C,H-.0005,(float(b.y)+4.+4.*R())*C)-p;float r=length(d);d/=r;float cs=dot(n,d);if(cs<=0.||d.y<=0.)return vec2(0);float e=gain*15.*cs*d.y*8.*C*C/(PI*max(r*r,.02));if(e<.004||trace(p,d).t<r-.02)return vec2(0);return k.y==1?vec2(e,0):vec2(0,e);}
void main(){ivec2 f=ivec2(gl_FragCoord.xy);rs=uint(f.x)*1973u+uint(f.y)*9277u+uint(uPass)*26699u+7u;R();R();vec4 G=texelFetch(uG,f,0);float dist=G.x;int n=int(G.y);vec3 V=normalize(uFwd+uRight*(v.x*2.-1.)*uTan.x+uUp*(v.y*2.-1.)*uTan.y),P=uCam+V*dist;vec4 now=vec4(0);
 if(n>=0){vec3 N=dirOf(n),p=P+N*.006;ivec2 at=ivec2(floor(p.xz/(C*10.)));vec2 e=vec2(0);
  if(n!=5){for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++)e+=lamps(p,N,(at+ivec2(i,j))*10,1.);
   for(int i=0;i<FAR;i++){ivec2 q=ivec2(int(R()*4.999)-2,int(R()*4.999)-2);if(max(abs(q.x),abs(q.y))>1)e+=lamps(p,N,(at+q)*10,25./float(FAR));}}
  now=vec4(min(e.x,12.),0,min(e.y,12.),torch(p,N));vec3 t=abs(N.y)>.5?vec3(1,0,0):vec3(0,1,0),b=cross(N,t);
  for(int i=0;i<BOUNCES;i++){float u=(float(i)+R())/float(BOUNCES),a=2.*PI*R(),r=sqrt(u);Hit h=trace(p,t*cos(a)*r+b*sin(a)*r+N*sqrt(1.-u));if(h.n<0)continue;vec4 m=h.n<4?wallLight(h.p,h.n):flatLight(h.p.xz,h.n==4);vec3 hn=dirOf(h.n);now+=vec4(0,min(m.r+m.g,4.),min(m.b,4.),min(torch(h.p+hn*.006,hn),4.))*(h.n<4?.62:h.n==5?.76:.2)/float(BOUNCES);}}
 float far=min(dist,30.),T=1.,j=R();vec3 fog=vec3(0);
 for(int i=0;i<STEPS;i++){float f0=float(i)/float(STEPS),f1=float(i+1)/float(STEPS);f0*=f0;f1*=f1;float d=mix(f0,f1,j)*far;vec3 q=uCam+V*d;vec2 nw=q.xz/W;float n1=texture(uNoise,nw*9.+vec2(uTime*.0040,uTime*.0025)).r,n2=texture(uNoise,nw*25.-vec2(uTime*.0060,-uTime*.0035)).g;
  float den=FOG*(.030+.75*(low(uCam.y+V.y*f0*far)+4.*low(q.y)+low(uCam.y+V.y*f1*far))/6.*smoothstep(.30,.72,n1*.65+n2*.35)+.05*n2),dt=1.-exp(-den*(f1-f0)*far);vec4 L=flatLight(q.xz,true);vec3 glow=LAMP*((L.r+L.g*.8)*uPow.x+L.b*uPow.y)*.5+vec3(.020,.028,.026)*uPow.x;
  if(uPow.z>0.){vec3 y=q-uTor;float r=length(y),c=beam(y/r);if(c>.01&&sees(q,uTor))glow+=vec3(1.,.95,.86)*c*.9/(1.+r*r*.30);}fog+=T*dt*glow;T*=1.-dt;}
 vec4 mist=vec4(fog,T);vec3 q=P-pCam;float z=dot(q,pFwd),was=length(q),hist=0.;vec4 sl=vec4(0),sf=vec4(0);
 if(uKeep>0.&&z>.02){vec2 uv=vec2(dot(q,pRight)/uTan.x,dot(q,pUp)/uTan.y)/z*.5+.5,sz=vec2(textureSize(uPM,0)),g=uv*sz-.5,fr=fract(g);ivec2 b=ivec2(floor(g));float sw=0.;
  for(int i=0;i<4;i++){ivec2 o=ivec2(i&1,i>>1),c=b+o;if(c.x<0||c.y<0||c.x>=int(sz.x)||c.y>=int(sz.y))continue;vec4 m=texelFetch(uPM,c,0);if(int(m.y)!=n||abs(m.x-was)>.04+was*.03)continue;float w=(o.x==1?fr.x:1.-fr.x)*(o.y==1?fr.y:1.-fr.y)+1e-3;sl+=texelFetch(uPL,c,0)*w;sf+=texelFetch(uPF,c,0)*w;hist+=m.z*w;sw+=w;}
  if(sw>.05){sl/=sw;sf/=sw;hist/=sw;}else hist=0.;}
 hist=clamp(hist+1.,1.,max(1.,min(uKeep,KEEP)));float a=1./hist;oL=mix(sl,now,vec4(a,a,a,max(a,.22)));oM=vec4(dist,float(n),hist,1);oF=mix(sf,mist,max(a,.10));}`;
  const CLEAN = HDR + LOOK + `in vec2 v;uniform sampler2D uT,uM;uniform vec3 uRight,uUp,uFwd;uniform vec2 uTan;uniform int uStep;out vec4 o;
vec3 at(ivec2 c,vec2 sz,float d){vec2 q=(vec2(c)+.5)/sz*2.-1.;return normalize(uFwd+uRight*q.x*uTan.x+uUp*q.y*uTan.y)*d;}
void main(){ivec2 f=ivec2(gl_FragCoord.xy),sz=textureSize(uM,0);vec4 m=texelFetch(uM,f,0),c0=texelFetch(uT,f,0);if(m.y<0.){o=c0;return;}vec3 N=dirOf(int(m.y)),p=at(f,vec2(sz),m.x);vec4 s=c0*4.,sw=vec4(4),tol=(.05+abs(c0)*.35)*(1.+12./m.z);tol.a*=2.;
 for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){if(i==0&&j==0)continue;ivec2 c=f+ivec2(i,j)*uStep;if(c.x<0||c.y<0||c.x>=sz.x||c.y>=sz.y)continue;vec4 k=texelFetch(uM,c,0);if(k.y!=m.y)continue;vec3 q=at(c,vec2(sz),k.x)-p;vec4 t=texelFetch(uT,c,0),w=(i==0||j==0?2.:1.)*exp(-abs(dot(q,N))*40.)*exp(-abs(t-c0)/tol);s+=t*w;sw+=w;}o=s/sw;}`;
  const pG = prog(SCENE_V, GBUF), pRays = prog(FSQ, RAYS), pClean = prog(FSQ, CLEAN); let B = null, side = 0, past = null, kept = 0, tick = 0;
  forget = () => { kept = 0; };
  const size = (w, h) => {
    if (B && B.w === w && B.h === h) return; if (B) { B.tx.forEach((t) => gl.deleteTexture(t)); B.fb.forEach((f) => gl.deleteFramebuffer(f)); gl.deleteRenderbuffer(B.d); }
    const tx = [], fb = [], T = (int, type) => { const t = tex(w, h, int, type, null, gl.NEAREST, gl.CLAMP_TO_EDGE); tx.push(t); return t; }, half = () => T(gl.RGBA16F, gl.HALF_FLOAT), F = (list) => { const f = gl.createFramebuffer(); fb.push(f); gl.bindFramebuffer(gl.FRAMEBUFFER, f); list.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(list.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return f; };
    const g = T(gl.RGBA32F, gl.FLOAT), gf = F([g]), d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    const acc = [0, 1].map(() => { const l = half(), m = T(gl.RGBA32F, gl.FLOAT), q = half(); return { l, m, q, f: F([l, m, q]) }; }), wash = [0, 1].map(() => { const t = half(); return { t, f: F([t]) }; }); B = { w, h, g, gf, d, acc, wash, tx, fb }; forget();
  };
  castRays = (c, geometry) => {
    size(Math.max(2, RT.w / LIVE.div | 0), Math.max(2, RT.h / LIVE.div | 0)); const { w, h, g, gf, acc, wash } = B, near = (a, b) => a + Math.round((b - a) / W) * W; gl.viewport(0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gf); gl.enable(gl.DEPTH_TEST); gl.clearColor(60, -1, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(pG.p); setView(pG.u, c); geometry(pG.u); gl.disable(gl.DEPTH_TEST);
    const old = acc[side], out = acc[1 - side], u = pRays.u; past = past || c; gl.bindFramebuffer(gl.FRAMEBUFFER, out.f); gl.useProgram(pRays.p); setView(u, c);
    [['uMap', tMap], ['uLM', lm[cur].t], ['uNoise', sheets[0]], ['uG', g], ['uPL', old.l], ['uPM', old.m], ['uPF', old.q]].forEach(([n, t], i) => bind(pRays, n, i, t));
    gl.uniform3f(u.pCam, near(past.cam[0], c.cam[0]), past.cam[1], near(past.cam[2], c.cam[2])); gl.uniform3fv(u.pRight, past.right); gl.uniform3fv(u.pUp, past.up); gl.uniform3fv(u.pFwd, past.fwd); gl.uniform3fv(u.uTor, c.cam.map((q, i) => q + c.right[i] * 0.2 - c.up[i] * 0.17));
    gl.uniform4fv(u.uPow, c.pow); gl.uniform1f(u.uTime, c.time); gl.uniform1f(u.uKeep, kept); gl.uniform1i(u.uPass, tick++ % 65536); full(); side = 1 - side; past = c; kept = Math.min(LIVE.keep, kept + 1);
    gl.useProgram(pClean.p); setView(pClean.u, c); bind(pClean, 'uM', 1, out.m); let from = out.l; [1, 2, 4, 1].slice(0, LIVE.clean).forEach((s, i) => { gl.bindFramebuffer(gl.FRAMEBUFFER, wash[i & 1].f); bind(pClean, 'uT', 0, from); gl.uniform1i(pClean.u.uStep, s); full(); from = wash[i & 1].t; });
    return { light: from, meta: out.m, mist: out.q };
  };
}
```

## 9. Water (optional)

Works with baked or live light. Set `SHARE` in section 3 (or `?water=0.3`) to turn that share of the bays into pools. Water costs nothing where none is on screen.

**What makes water believable, most important first**
1. **Two rays per pixel:** one mirrored into the room, one bent down into the pool. A flat blue surface with a shiny spot never looks like water.
2. **Fresnel mix:** 2% mirror looking straight down, almost all mirror at a low angle. Do not raise the 2% to make it "shinier"; that is what makes it look like plastic.
3. **Color from distance, not paint:** light fades with the length of its path under water, red first. Shallow water is then nearly clear and deep water blue-green by itself. The surface has no color.
4. **Small, slow waves:** two noise layers drifting in different directions. Indoor water is almost still. If reflected lamps break into confetti, halve `waves`; if their edges look torn, read the wave noise at a blurrier level (the `3.` in `swell`).
5. **Caustics:** bright lines where two drifting noise layers are equal. Use the same function on the pool floor and, much weaker, on walls and ceilings near the pool. Moving light in the room sells the water more than the water does.
6. **A tiled pool with a rim:** straight lines under the surface show the bending. Fade the grout with distance or it shimmers.

The basin is not real geometry: the bent ray walks the grid cells under the surface until it meets a dry cell (a pool wall) or the bottom. Any pool shape works and no mesh is needed. If the player must walk down steps into it, give each cell a floor height in the grid and use it in the mesh, the rays and the collisions.

| Setting | Does | Try |
|---|---|---|
| `depth` | Pool depth in meters | 0.3 for a flooded floor, 1.1 for a pool, 3 for a dark one |
| `waves` | Slope of the waves | 0.4 still, 1 indoors, 2.5 disturbed |
| `fade` | Light lost per meter: red, green, blue | `[1.25, 0.2, 0.17]` clear; `[1.4, 0.7, 1.1]` green and stale |
| `murk` | Color the water itself scatters back | Near black for clear water |
| `caustics` | Strength of the light lines | 0 when no lamp shines on the pool |
| `wade` | How far the eye drops in the water | Below `depth`, and at most 0.75 so the eye stays above the surface |

- **Puddles and wet floors** need only the mirrored ray: multiply it by the Fresnel value and a noise mask, and darken the floor under it.
- **Ripples around the player:** rings that fade with distance, driven by walking speed.
- **Reflections of patterned walls** need `textureLod` with a level that rises with distance. Plain `texture` picks its level from neighboring pixels, and neighboring rays land far apart.
- **Too turquoise?** Lower `murk` before `fade`; bright rooms need less. **Light lines like lightning?** Lower the `.4` in `shimmer`: on walls they should be noticed only when they move.
- **Keep the mirrored ray above the surface** (`abs(r.y)`), or wave slopes send it into the floor and leave black specks.
- Respect `prefers-reduced-motion`: the frame loop stops the waves by holding `uTime` at 0.

```js
const WATER = { depth: 1.1, waves: 1, fade: [1.25, 0.2, 0.17], murk: [0.01, 0.075, 0.08], caustics: 1, wade: 0.7 }, num = (x) => (+x).toFixed(4), v3 = (a) => `vec3(${a.map(num)})`;
const WATER_F = `const bool POOLS=${SHARE > 0};const float DEEP=${num(WATER.depth)},WAVES=${num(WATER.waves)},SHINE=${num(WATER.caustics)};const vec3 FADE=${v3(WATER.fade)},MURK=${v3(WATER.murk)};
bool wetAt(vec2 p){return cellAt(ivec2(floor(p/C))).z>0;}
float caustic(vec2 p){vec2 q=p/W;float a=texture(uNoise,q*35.+vec2(uTime*.013,uTime*.009)).r,b=texture(uNoise,q*41.-vec2(uTime*.011,-uTime*.012)).g;return SHINE*pow(clamp(1.-abs(a-b)*4.2,0.,1.),5.);}
float swell(vec2 p){vec2 q=p/W;return textureLod(uNoise,q*12.+vec2(uTime*.0050,uTime*.0032),3.).r*.6+textureLod(uNoise,q*31.-vec2(uTime*.0085,uTime*.0061),3.).g*.25;}
vec3 ripple(vec2 p){const float e=.12;float a=swell(p);vec2 g=vec2(swell(p+vec2(e,0))-a,swell(p+vec2(0,e))-a)*.8*WAVES,d=mod(p-uWade.xy+W*.5,W)-W*.5;float r=length(d)+.001;g+=d/r*cos(r*15.-uTime*8.)*exp(-r*1.3)*uWade.z*.18;return normalize(vec3(-g.x,1,-g.y));}
vec3 seen(Hit h){if(h.n<0)return vec3(0);if(h.n==5&&h.c.x>-9000){int g=cellAt(h.c).y;vec2 q=abs(mod(h.p.xz,3.)-vec2(1.5,1.8));float k=smoothstep(.31,.25,q.x)*smoothstep(.61,.55,q.y);if(g>0&&k>0.)return LAMP*level(g)*5.*k;}
 vec4 L=h.n<4?wallLight(h.p,h.n):flatLight(h.p.xz,h.n==4);vec3 c=h.n<4?textureLod(uWall,vec2(h.n<2?h.p.z:h.p.x,h.p.y)/WS,2.+log2(1.+h.t)).rgb:h.n==5?vec3(.74,.72,.65):wetAt(h.p.xz)?vec3(.10,.26,.27):vec3(.12,.04,.045);return c*lit(L,vec3(1));}
vec3 water(vec3 p,vec3 V,float spot){vec3 w=ripple(p.xz),r=reflect(V,w);r.y=abs(r.y)+.004;float fr=.02+.98*pow(1.-max(dot(-V,w),0.),5.);vec3 up=seen(trace(p+vec3(0,.004,0),normalize(r))),d=refract(V,w,.752);d+=vec3(equal(d,vec3(0)))*1e-6;d.y=min(d.y,-.02);
 ivec2 c=ivec2(floor(p.xz/C)),st=ivec2(sign(d.xz));vec2 inv=abs(C/d.xz),tm=((vec2(c)+max(vec2(st),0.))*C-p.xz)/d.xz;float len=DEEP/-d.y,t=0.;int side=0;
 for(int i=0;i<48;i++){t=min(tm.x,tm.y);if(t>=len)break;int ax=tm.x<tm.y?1:2;if(ax==1){c.x+=st.x;tm.x+=inv.x;}else{c.y+=st.y;tm.y+=inv.y;}if(cellAt(c).z==0){len=t;side=ax;break;}}
 vec3 h=p+d*len;vec2 u=side==1?h.zy:side==2?h.xy:h.xz,g=abs(fract(u/.15)-.5);float far=length(vR)+len,grout=smoothstep(.485-.004*far,.495,max(g.x,g.y))*smoothstep(14.,5.,far);
 vec4 L=flatLight(h.xz-(side==1?vec2(float(st.x)*.15,0):side==2?vec2(0,float(st.y)*.15):vec2(0)),true);L.r*=.7+1.3*caustic(h.xz+h.y);
 vec3 down=mix(vec3(.66,.74,.71),vec3(.34,.40,.38),grout)*(side==0?1.:.7)*(lit(L,vec3(.9,1.,.96))+vec3(1.,.95,.86)*spot*(.5+1.6*caustic(h.xz)));
 down=down*exp(-FADE*len)+(1.-exp(-len*.55))*MURK*dot(lit(L,vec3(1)),vec3(.33));return mix(down,up,fr);}
vec3 shimmer(vec3 p,int n){vec3 N=dirOf(n);Hit h=trace(p+N*.03,n==5?vec3(0,-1,0):normalize(N*.55+vec3(0,-1,0)));if(h.n!=4||h.c.x<-9000||!wetAt(h.p.xz))return vec3(0);vec4 L=flatLight(h.p.xz,true);L.g=0.;return lit(L,vec3(1))*caustic(h.p.xz*.7+(n<2?p.zy:n<4?p.xy:p.xz)*.12)*.4*exp(-h.t*.28);}
`;
```

## 10. Scene shader

Color is albedo × light, plus lit panels, water, wet-carpet reflections of the ceiling panels and the flashlight. `surface()` returns the live light when it is on and the baked light otherwise. Add wear here, by world position.

```js
const SCENE_F = HDR + LOOK + TRACE + JOIN + `in vec3 vP,vR;flat in ivec2 vM;uniform sampler2D uNoise,uFloor,uWall,uCeil;uniform vec3 uFwd;uniform vec4 uPow,uWade;uniform float uTime;out vec4 o;
float h2(vec2 p){uvec2 u=uvec2(ivec2(floor(p+.5)))*uvec2(1597334673u,3812015801u);uint n=(u.x^u.y)*1597334673u;n^=n>>15;n*=2246822519u;n^=n>>13;return float(n)/4294967296.;}
vec3 lit(vec4 m,vec3 tint){return LAMP*(m.r*uPow.x+m.b*uPow.y)+LAMP*tint*m.g*uPow.x;}
float level(int g){return g==1?uPow.x:g==2?uPow.y:0.;}
` + WATER_F + `void main(){vec3 p=vP,V=normalize(vR),alb,E,add=vec3(0);float dist=length(vR);int n=vM.x,m=vM.y;vec2 w=mod(p.xz,W);vec4 S=surface(n,dist,p);
 float cd=dot(V,uFwd),spot=LIVE?S.a:(smoothstep(.86,.985,cd)*.55+smoothstep(.965,.992,cd))*max(dot(-V,dirOf(n)),0.)*9./(1.+dist*dist*.55);
 if(POOLS&&m==10&&wetAt(p.xz)){alb=E=vec3(0);add=water(p,V,spot*uPow.z);}
 else if(m==10){vec4 t=texture(uFloor,w/FS),a=texture(uNoise,w/W*5.),b=texture(uNoise,w/W*15.);alb=t.rgb*(1.+.55*(t.a-texture(uFloor,w/FS+vec2(.0025,.0035)).a))*(1.+.22*smoothstep(.45,.75,a.g*.7+b.r*.3));
  float k=a.r*.78+b.g*.22,wet=smoothstep(.565,.66,k);alb*=mix(vec3(1),vec3(.47,.44,.42),wet)*(1.-.25*smoothstep(.53,.565,k)*(1.-wet))*(.86+.28*b.b);E=lit(S,vec3(.92,1.,.9));if(POOLS&&(wetAt(p.xz+vec2(.09,0))||wetAt(p.xz-vec2(.09,0))||wetAt(p.xz+vec2(0,.09))||wetAt(p.xz-vec2(0,.09)))){alb=vec3(.52,.58,.54);wet=0.;}
  vec3 r=reflect(V,normalize(vec3((b.r-.5)*.14,1,(b.g-.5)*.14)));vec2 q=w+r.xz/max(r.y,.03)*H;float far=length(q-w);if(far<16.){vec2 by=floor(q/3.)*3.,s=vec2(.10+.05*far),d=smoothstep(vec2(.3,.6)+s,vec2(.3,.6)-s,abs(q-by-vec2(1.5,1.8)));
   add+=LAMP*level(cellAt(ivec2(floor(by/C+.5))+4).y)*d.x*d.y*(.03+.5*pow(1.-max(-V.y,0.),4.))*wet*t.a*.9*smoothstep(16.,9.,far)*clamp(S.r*1.5,0.,1.);}}
 else if(m==11&&STONE){int g=cellAt(ivec2(floor(w/C))).y;vec4 t=texture(uCeil,w/2.4),b=texture(uNoise,w/W*9.);alb=t.rgb*(1.+1.2*(t.a-texture(uCeil,w/2.4+.004).a))*(.6+.8*b.r);E=lit(S,vec3(1.,.9,.8));
  if(g>0){vec2 q=abs(w-floor(w/3.)*3.-vec2(1.5,1.8)),f=abs(fract(w/.15)-.5);float ed=min(.3-q.x,.6-q.y),k=smoothstep(.0,.01,ed),bar=max(smoothstep(.36,.40,max(f.x,f.y)),1.-smoothstep(.035,.045,ed)),coal=texture(uNoise,w*1.7+uTime*.004).a*texture(uNoise,w*.9-uTime*.003).r;alb=mix(alb,vec3(.03),k);add+=k*(1.-bar)*LAMP*level(g)*(1.+18.*coal*coal);}}
 else if(m==11){int g=cellAt(ivec2(floor(w/C))).y;vec2 ti=floor(w/.6),tu=w/.6-ti,uv=h2(ti+3.)<.5?w/.6:w.yx/.6+.37;float fw=fwidth(p.x)+fwidth(p.z);vec4 t=texture(uCeil,uv),a=texture(uNoise,w/W*12.),b=texture(uNoise,w/W*35.);alb=t.rgb*(.93+.1*h2(ti+9.));
  if(h2(ti+41.)<.05){float d=length(tu-.5-.25*(vec2(h2(ti),h2(ti+5.))-.5))*(1.25+a.r-.5),s=smoothstep(.52,.2,d+.35*(b.r-.5));alb*=mix(vec3(1),vec3(.70,.53,.31),s*.7)*mix(vec3(1),vec3(.6,.42,.22),smoothstep(.07,0.,abs(s-.3))*.6);}
  float ed=min(min(tu.x,1.-tu.x),min(tu.y,1.-tu.y))*.6;alb*=.72+.28*smoothstep(0.,.035,ed-.012);E=lit(S,vec3(1.04,.90,.84));
  if(g>0){vec2 lq=w-floor(w/3.)*3.-vec2(1.5,1.8);ed=min(.3-abs(lq.x),.6-abs(lq.y));float k=smoothstep(.02,.022+fw,ed),x=lq.x+V.x/max(V.y,.12)*.045,tube=0.;for(int i=-1;i<=1;i++)tube+=exp(-pow((x-float(i)*.18)/.055,2.));alb=mix(alb,vec3(.55,.54,.47),k);add+=k*LAMP*level(g)*(2.6+3.6*tube);}
  if(g==0||ed<.02)alb=mix(alb,vec3(.80,.79,.72),1.-smoothstep(.012-.5*fw,.0125+.5*fw,ed));}
 else{E=lit(S,n<4?vec3(1.,.96,.86):vec3(1.04,.90,.84));float al=n<2?p.z:p.x,s0=float(n)*.23;
  if(m==0){vec2 u=n<4?vec2(al,p.y):p.xz;vec4 t=texture(uWall,u/WS),a=texture(uNoise,vec2(al/W*8.,p.y*.09+s0)),b=texture(uNoise,vec2(al/W*30.,p.y*.4+s0)),d=texture(uNoise,vec2(al/W*96.,p.y*.05+s0));alb=t.rgb*(1.+(STONE?1.2:.35)*(t.a-texture(uWall,u/WS+vec2(0,.003)).a));
   float low=smoothstep(.75,0.,p.y-(a.r-.5)*1.7),damp=smoothstep(.35,.85,low*(.55+.9*(b.r-.2))),top=smoothstep(1.3,2.7,p.y)*smoothstep(.56,.68,a.g)*smoothstep(.35,.7,d.r);
   alb*=mix(vec3(1),vec3(.70,.60,.42),damp*.75)*(1.-.13*smoothstep(.10,0.,abs(damp-.45))*step(.05,low))*mix(vec3(1),vec3(.68,.54,.34),top*.7)*(.93+.14*a.b);
   float fw=fwidth(al);if(n<4)alb*=(1.-(STONE?0.:.22)*(1.-smoothstep(.0006,.0016+fw,abs(mod(al+.3,.6)-.3)))*smoothstep(.02,.002,fw))*(1.-.35*exp(-max(p.y-.1,0.)*26.))*(1.-.2*exp(-(H-p.y)*20.));}
  else alb=m==1?vec3(.115,.088,.066):m==2?vec3(.74,.73,.66):STONE?vec3(.16,.145,.125):vec3(.24,.14,.075);}
 if(POOLS&&n!=4&&dist<14.)E+=shimmer(p,n)*smoothstep(14.,9.,dist);
 vec3 col=alb*(E+vec3(1.,.95,.86)*uPow.z*spot)+add;o=vec4(LIVE?col*mist.a+mist.rgb:mix(col,vec3(.30,.35,.31)*(.12+.88*uPow.x),1.-exp(-dist*uPow.w)),1);}`;
const pScene = prog(SCENE_V, SCENE_F), walls = mesh(V), wallCount = V.length / 5, pl = [];
for (const [y, n, m] of [[0, 4, 10], [H, 5, 11]]) for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) pl.push(a * 2 * W, y, b * 2 * W, n, m);
const planes = mesh(pl);
```

## 11. Camera look

- Render to a multisampled 16-bit float target, so lamps stay brighter than white until the film curve.
- Glow only from values above 1. Then film contrast, slight color fringing, dark corners and grain. Keep each one barely visible; if you notice it, halve it.
- **Camcorder mode (optional):** sample at 480 lines, smear color sideways, add scan lines, noise and a REC label.

```js
const BLUR = HDR + 'in vec2 v;uniform sampler2D uT;uniform vec2 uD;uniform float uCut;out vec4 o;void main(){vec3 s=vec3(0);float w=0.;for(int i=-6;i<=6;i++){float k=exp(-float(i*i)/14.);vec3 c=min(texture(uT,v+uD*float(i)).rgb,vec3(12));if(uCut>0.)c*=smoothstep(uCut,uCut*2.5,max(c.r,c.g));s+=c*k;w+=k;}o=vec4(s/w,1);}';
const POST = HDR + `in vec2 v;uniform sampler2D uT,uB1,uB2;uniform float uTime,uCamc,uAsp;out vec4 o;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 get(vec2 u){vec3 x=(texture(uT,u).rgb+texture(uB1,u).rgb*.10+texture(uB2,u).rgb*.11)*.86;x=pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.),vec3(1./2.2));return mix(x,x*x*(3.-2.*x),.35);}
void main(){vec2 c=v-.5;float r2=dot(c,c);vec3 k;
 if(uCamc>.5){vec2 u=.5+c*(.93+.16*r2);float ln=floor(v.y*480.),px=1./(480.*uAsp);u.x+=(h(vec2(ln,floor(uTime*30.)))-.5)*.0011;u.y=(floor(u.y*480.)+.5)/480.;vec3 a=get(u),q=(get(u+vec2(px*3.,0))+get(u+vec2(px*6.,0))+a)/3.;const vec3 Y=vec3(.299,.587,.114);k=vec3(dot(a,Y))+(q-dot(q,Y))*.86+(h(vec2(floor(v.x*uAsp*480.),ln)+fract(uTime)*91.)-.5)*.09;k=k*(.95+.05*sin(v.y*3015.))*.93+.035;k*=1.-.75*r2;}
 else{vec2 a=c*r2*.006;k=vec3(get(v+a).r,get(v).g,get(v-a).b)+(h(gl_FragCoord.xy+fract(uTime)*113.)-.5)*.038;k*=1.-.55*r2;}o=vec4(k,1);}`;
const pBlur = prog(FSQ, BLUR), pPost = prog(FSQ, POST); let RT = null, scale = Math.min(devicePixelRatio || 1, 1.5);
const samples = Math.min(4, gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] || 0);
const resize = () => {
  const w = Math.max(2, cv.clientWidth * scale | 0), h = Math.max(2, cv.clientHeight * scale | 0); if (RT && RT.w === w && RT.h === h) return;
  if (RT) { RT.all.forEach((q) => { gl.deleteTexture(q.t); gl.deleteFramebuffer(q.f); }); RT.rb.forEach((r) => gl.deleteRenderbuffer(r)); gl.deleteFramebuffer(RT.ms); }
  cv.width = w; cv.height = h; const ms = gl.createFramebuffer(), rb = [gl.RGBA16F, gl.DEPTH_COMPONENT24].map((fmt, i) => { const r = gl.createRenderbuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, i ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r); return r; });
  const all = [1, 4, 4, 16, 16].map((d) => { const a = Math.max(1, w / d | 0), b = Math.max(1, h / d | 0), t = tex(a, b, gl.RGBA16F, gl.HALF_FLOAT, null, gl.LINEAR, gl.CLAMP_TO_EDGE); return { t, f: fbo(t), w: a, h: b }; }); RT = { w, h, ms, rb, all };
};
const blur = (a, b, dx, dy, cut) => { gl.bindFramebuffer(gl.FRAMEBUFFER, b.f); gl.viewport(0, 0, b.w, b.h); gl.useProgram(pBlur.p); bind(pBlur, 'uT', 0, a.t); gl.uniform2f(pBlur.u.uD, dx / b.w, dy / b.h); gl.uniform1f(pBlur.u.uCut, cut); full(); };
```

## 12. Movement and sound

- Collide a 20 cm radius against the same grid, in small substeps, one axis at a time, so walls are slid along.
- Pointer lock can be refused (sandboxed pages): always keep drag-to-look. Respect `prefers-reduced-motion` by dropping head bob and flicker.
- Tie footsteps to distance walked, never to a timer. Ballast hum is 120 Hz and its multiples, louder near working panels.
- In water, walk slower, lower the eye and swap the footstep for a longer, brighter splash.
- Start audio only from a click. Keep flicker gentle, never a fast full-screen strobe.

```js
const me = { x: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, eye: 1.6, bob: 0, sway: 0, sink: 0, torch: Q.has('torch') ? 1 : 0, camc: Q.has('camcorder') }, key = {}, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const solid = (x, z) => !passable(cell(Math.floor(x / C), Math.floor(z / C)));
const open = (x, z) => { for (const b of [-0.2, 0, 0.2]) for (const a of [-0.2, 0, 0.2]) if (solid(x + a, z + b)) return false; return true; };
const reach = (x, z, a) => { let d = 0; while (d < 22 && !solid(x + Math.sin(a) * d, z - Math.cos(a) * d)) d += 0.2; return d; };
const isPool = (x, z) => pool[wrap(Math.floor(z / C)) * N + wrap(Math.floor(x / C))] > 0;
const lampAt = (x, z) => lamp[wrap(Math.floor(z / 3) * K + 5) * N + wrap(Math.floor(x / 3) * K + 4)];
const find = (score) => { let best = -1e9; for (let q = 0; q < 2000; q++) { const x = rnd() * W, z = rnd() * W, a = rnd() * 6.283; if (!open(x, z)) continue; const s = score(x, z, a); if (s > best) { best = s; Object.assign(me, { x, z, yaw: a }); } } };
const VIEWS = {
  spawn: () => find((x, z, a) => { let s = Math.min(15, reach(x, z, a)); for (const o of [-0.5, -0.25, 0.25, 0.5]) s -= 0.6 * Math.abs(reach(x, z, a + o) - 6); for (let d = 2; d < 14; d += 1.5) if (lampAt(x + Math.sin(a) * d, z - Math.cos(a) * d) === 1) s++; return s; }),
  corridor: () => find((x, z, a) => reach(x, z, a) - Math.abs(reach(x, z, a + 0.5) - 3) - Math.abs(reach(x, z, a - 0.5) - 3)),
  closeup: () => { find((x, z, a) => (lampAt(x, z) === 1 ? 5 : 0) - 9 * Math.abs(reach(x, z, a) - 1.2)); me.pitch = -0.3; },
  water: () => { find((x, z, a) => { let s = isPool(x, z) ? -9 : 0; for (let d = 1; d < 6; d += 0.5) if (reach(x, z, a) > d && isPool(x + Math.sin(a) * d, z - Math.cos(a) * d)) s++; return s; }); me.pitch = -0.32; },
  room: () => { const r = placed[0]; find((x, z, a) => { const dx = mod(r.x - x + W / 2, W) - W / 2, dz = mod(r.z - z + W / 2, W) - W / 2; return Math.abs(dx) < r.w / 2 - 0.4 && Math.abs(dz) < r.d / 2 - 0.4 ? Math.min(12, reach(x, z, a)) + 4 * Math.cos(a - Math.atan2(dx, -dz)) + Math.hypot(dx, dz) / 2 : -99; }); },
  dark: () => find((x, z, a) => { let s = Math.min(9, reach(x, z, a)) * 0.4; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) if (lampAt(x + i * 3, z + j * 3) !== 1) s++; return s; })
};
(VIEWS[Q.get('view')] || VIEWS.spawn)(); if (begin && !Q.has('view')) Object.assign(me, begin);
let playing = false, ready = false, muted = false, drag = null, ac, out, hum, noise, steady = 1, fail = 1, dip = 60, stepNo = 0;
const vol = () => ac && out.gain.setTargetAtTime(playing && !muted ? 0.8 : 0, ac.currentTime, 0.15);
const burst = (f, g, t) => { if (!ac) return; const s = ac.createBufferSource(), a = ac.createGain(), lp = ac.createBiquadFilter(), n = ac.currentTime; s.buffer = noise; lp.frequency.value = f; a.gain.setValueAtTime(0, n); a.gain.linearRampToValueAtTime(g, n + 0.012); a.gain.exponentialRampToValueAtTime(0.0005, n + t); s.connect(lp).connect(a).connect(out); s.start(n, Math.random()); s.stop(n + t); };
const sound = () => {
  if (!ac) { ac = new AudioContext(); out = ac.createGain(); out.gain.value = 0; out.connect(ac.destination); hum = ac.createGain(); hum.gain.value = 0; hum.connect(out); noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1; });
    for (const [f, g] of [[60, 0.05], [120, 0.09], [240, 0.05], [360, 0.03], [600, 0.014], [1080, 0.006]]) { const o = ac.createOscillator(), a = ac.createGain(), lp = ac.createBiquadFilter(); o.type = f < 400 ? 'sawtooth' : 'sine'; o.frequency.value = f; a.gain.value = g; lp.frequency.value = 900; o.connect(a).connect(lp).connect(hum); o.start(); } }
  ac.resume(); vol();
};
const start = () => { if (!ready) return; playing = true; $('menu').hidden = true; cv.focus(); sound(); try { cv.requestPointerLock()?.catch?.(() => {}); } catch (e) { drag = null; } };
const pause = () => { playing = false; for (const k in key) key[k] = 0; $('menu').hidden = false; $('go').textContent = 'Keep walking'; if (document.pointerLockElement) document.exitPointerLock(); vol(); };
$('go').onclick = start; document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && playing) pause(); });
addEventListener('keydown', (e) => { if (!playing || e.repeat) return; key[e.code] = 1; if (e.code === 'KeyF') me.torch = 1 - me.torch; if (e.code === 'KeyV') me.camc = !me.camc; if (e.code === 'KeyM') { muted = !muted; vol(); } if (e.code === 'Escape') pause(); });
addEventListener('keyup', (e) => { key[e.code] = 0; }); addEventListener('blur', () => { for (const k in key) key[k] = 0; });
const turn = (x, y, k) => { me.yaw += x * k; me.pitch = Math.max(-1.45, Math.min(1.45, me.pitch - y * k)); };
document.addEventListener('mousemove', (e) => { if (playing && document.pointerLockElement) turn(e.movementX, e.movementY, 0.0021); });
cv.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); }); cv.addEventListener('pointerup', () => { drag = null; });
cv.addEventListener('pointermove', (e) => { if (playing && drag && !document.pointerLockElement) { turn(e.clientX - drag[0], e.clientY - drag[1], 0.0045); drag = [e.clientX, e.clientY]; } });
const update = (dt, t) => {
  if (calm || preview) fail = 0.8; else { const s = Math.sin(t * 1.7) + Math.sin(t * 2.9 + 1) + Math.sin(t * 0.63); fail += ((s > 1.15 ? 0.35 : s < -1.9 ? 0.08 : 1) - fail) * Math.min(1, dt * 12); }
  if (!playing) return;
  if ((dip -= dt) < 0) { const q = -dip; steady = calm ? 1 : q < 4.5 ? Math.max(0.13, 1 - q * 2) : Math.min(1, 0.13 + (q - 4.5)); if (q > 6) { steady = 1; dip = 80 + Math.random() * 90; } }
  let f = (key.KeyW || key.ArrowUp ? 1 : 0) - (key.KeyS || key.ArrowDown ? 1 : 0), s = (key.KeyD ? 1 : 0) - (key.KeyA ? 1 : 0); const l = Math.hypot(f, s) || 1; f /= l; s /= l; me.yaw += ((key.ArrowRight ? 1 : 0) - (key.ArrowLeft ? 1 : 0)) * dt * 1.9;
  me.sink += ((isPool(me.x, me.z) ? WATER.wade : 0) - me.sink) * Math.min(1, dt * 4);
  const run = key.ShiftLeft || key.ShiftRight, sp = (key.KeyC ? 0.85 : run ? 3.9 : 1.75) * (1 - 0.6 * me.sink), sy = Math.sin(me.yaw), cy = Math.cos(me.yaw), k = 1 - Math.exp(-dt * 9); me.vx += ((sy * f + cy * s) * sp - me.vx) * k; me.vz += ((-cy * f + sy * s) * sp - me.vz) * k;
  for (let i = 0; i < 4; i++) { const nx = me.x + me.vx * dt / 4, nz = me.z + me.vz * dt / 4; if (open(nx, me.z)) me.x = nx; else me.vx = 0; if (open(me.x, nz)) me.z = nz; else me.vz = 0; }
  me.x = (me.x + W) % W; me.z = (me.z + W) % W; const v = Math.hypot(me.vx, me.vz); me.bob += v * dt * (run ? 1.05 : 1.5) * Math.PI / 1.15; me.sway = calm ? 0 : Math.min(1, v / 1.75); me.eye += ((key.KeyC ? 0.95 : 1.6) - me.eye) * Math.min(1, dt * 8);
  const n = Math.floor(me.bob / Math.PI); if (n !== stepNo) { stepNo = n; if (v > 0.4) me.sink > 0.2 ? burst(1500, 0.3, 0.45) : burst(run ? 520 : 330, run ? 0.34 : 0.17, 0.16); }
  if (ac) { let q = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const g = lampAt(me.x + i * 3, me.z + j * 3); if (g === 1 || g === 2) q += (g === 1 ? 1 : fail) / (1 + (i * i + j * j) * 9); } hum.gain.setTargetAtTime((0.1 + 0.4 * Math.min(1.2, q)) * steady, ac.currentTime, 0.12); }
};
```

## 13. Frame loop

Bake a few strips per frame until done, showing progress. Afterwards lower the resolution if frames run long. The place wraps, so draw a copy of the walls at each offset within view.

```js
const draw = (t) => {
  resize(); const [full0, a0, a1, b0, b1] = RT.all, sy = Math.sin(me.yaw), cy = Math.cos(me.yaw), sp = Math.sin(me.pitch), cp = Math.cos(me.pitch), lat = Math.sin(me.bob) * 0.018 * me.sway, cx = me.x + cy * lat, cz = me.z + sy * lat, tn = 0.71, u = pScene.u;
  const view = { cam: [cx, me.eye - me.sink + Math.sin(me.bob * 2) * 0.022 * me.sway, cz], right: [cy, 0, sy], up: [-sy * sp, cp, cy * sp], fwd: [sy * cp, sp, -cy * cp], tan: [tn * RT.w / RT.h, tn], pow: [steady, fail, me.torch, 0.011], time: calm ? 0 : t % 4000 };
  const geometry = (u) => {
    gl.bindVertexArray(walls); for (const ox of [-W, 0, W]) for (const oz of [-W, 0, W]) { if (me.x < ox - 40 || me.x > ox + W + 40 || me.z < oz - 40 || me.z > oz + W + 40) continue; gl.uniform2f(u.uOff, ox, oz); gl.drawArrays(gl.TRIANGLES, 0, wallCount); }
    gl.uniform2f(u.uOff, 0, 0); gl.bindVertexArray(planes); gl.drawArrays(gl.TRIANGLES, 0, 12);
  };
  const live = LIVE && ready ? castRays(view, geometry) : null;
  gl.bindFramebuffer(gl.FRAMEBUFFER, RT.ms); gl.viewport(0, 0, RT.w, RT.h); gl.enable(gl.DEPTH_TEST); gl.clearColor(0.26, 0.3, 0.27, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  if (live || !LIVE) {
    gl.useProgram(pScene.p); bind(pScene, 'uMap', 0, tMap); bind(pScene, 'uLM', 1, lm[cur].t); ['uNoise', 'uFloor', 'uWall', 'uCeil'].forEach((n, i) => bind(pScene, n, 2 + i, sheets[i]));
    if (live) ['light', 'meta', 'mist'].forEach((n, i) => bind(pScene, ['uLight', 'uMeta', 'uMist'][i], 6 + i, live[n]));
    setView(u, view); gl.uniform4fv(u.uPow, view.pow); gl.uniform1f(u.uTime, view.time); gl.uniform4f(u.uWade, me.x, me.z, calm ? 0 : me.sink * Math.min(1, 0.3 + Math.hypot(me.vx, me.vz)), 0); geometry(u);
  }
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, RT.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, full0.f); gl.blitFramebuffer(0, 0, RT.w, RT.h, 0, 0, RT.w, RT.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.disable(gl.DEPTH_TEST);
  blur(full0, a0, 1, 0, 1.1); blur(a0, a1, 0, 1, 0); blur(a1, b0, 1, 0, 0); blur(b0, b1, 0, 1, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, RT.w, RT.h); gl.useProgram(pPost.p); bind(pPost, 'uT', 0, full0.t); bind(pPost, 'uB1', 1, a1.t); bind(pPost, 'uB2', 2, b1.t); gl.uniform1f(pPost.u.uTime, calm ? 0 : t % 60); gl.uniform1f(pPost.u.uCamc, me.camc ? 1 : 0); gl.uniform1f(pPost.u.uAsp, RT.w / RT.h); full();
};
let last = 0, slow = 0;
const frame = (ms) => {
  requestAnimationFrame(frame); const t = ms / 1000, raw = t - last, dt = Math.min(0.05, raw); last = t;
  if (!ready) { for (let i = preview || raw > 0.4 ? 10 : raw < 0.022 ? 4 : 1; i > 0 && pass < PASSES; i--) bakeStep(); ready = pass >= PASSES; $('go').disabled = !ready; $('go').textContent = ready ? 'Start walking' : 'Warming up the lights, ' + Math.floor(100 * pass / PASSES) + '%'; }
  else if (playing) { slow = Math.max(-60, slow + (raw > 0.026 && raw < 0.5 ? 1 : -1)); if (slow > 90 && scale > 0.7) { scale = Math.max(0.7, scale * 0.82); slow = 0; } }
  update(dt, t); draw(t);
};
if (preview) $('menu').hidden = true; requestAnimationFrame(frame);
window.clothWalk = { position: () => ({ x: me.x, y: me.eye - me.sink, z: me.z }), turn: (a) => { me.yaw += a; } };
window.walkTest = (seconds = 300) => {
  const was = playing, bays = new Set(); playing = true; dip = 1e9; let inWall = 0, metres = 0, turns = 0;
  for (let s = 0; s < seconds; s++) { key.KeyW = 1; key.ShiftLeft = s % 2; const x = me.x, z = me.z; for (let i = 0; i < 60; i++) update(1 / 60, last + s); if (!open(me.x, me.z)) inWall++; const d = Math.min(8, Math.hypot(me.x - x, me.z - z)); metres += d; if (d < 0.8) { me.yaw += 1.3 + rnd(); turns++; } bays.add((me.x / 3 | 0) + ',' + (me.z / 3 | 0)); }
  key.KeyW = key.ShiftLeft = 0; playing = was; dip = 60; return { inWall, metres: Math.round(metres), turns, bays: bays.size, glError: gl.getError() };
};
```

## 14. Look, fix, repeat

1. **Look at four views in one call:** `look_at_swatch({ path: "index.html", views: [{ label: "spawn", query: "preview=1" }, { label: "corridor", query: "preview=1&view=corridor" }, { label: "closeup", query: "preview=1&view=closeup" }, { label: "dark", query: "preview=1&view=dark&torch=1" }], settleMs: 6000 })`. Add `seed=` to try other plans, `rays=medium` for live rays, `water=0.3&view=water` for pools, and `room=9&view=room` for one of the strange rooms.
2. **List every defect, then fix them together.** Look for:
   - stains, vents or motifs that visibly repeat, or sit in lines (a weak hash)
   - a flat image: no dark corners, or the ceiling as bright as the walls
   - a floor that is too bright, saturated or speckled
   - light showing through a wall, or black seams at corners
   - a plan that feels like the same room again: fewer `halls`, longer `run`, more kinds of `ROOMS`
   - live rays: crawling grain, trails behind the flashlight, light bleeding past an edge
   - water: a surface like glass or plastic, no change with depth, tiles that shimmer in the distance
   - a look too close to a known photo or game: change the palette, motif and plan
3. **Test walking:** run `walk_test({ path: "index.html", start: "#go", seconds: 30 })`. It presses real keys through `window.clothWalk` and reports stuck spots, frame times and console errors. It cannot see this page's walls, so also run `walkTest()` in a browser console once the lights are ready: it walks 300 simulated seconds in a moment, and `inWall` and `glError` must be 0. If you have no browser, say that this check was not run.
4. **Check speed:** 60 frames per second on a laptop. If it is slow, lower `scale`, then step down the `rays` preset. The baked passes only affect loading. Test one open copy at a time: two pages share the graphics card and both look slow.
5. Stop after 2–3 passes, when a fresh look finds nothing on the list.

**Common mistakes**
- Hidden tabs run at 1 frame per second, so a bake there seems stuck. The loop above does more work per frame when it notices.
- Averaging into 16-bit floats over hundreds of passes loses light. Stay near 56 passes, or accumulate in `RGBA32F`.
- With live rays, call `forget()` after a teleport or a cut, or the old view smears into the new one.
- Changing `K`, bay size or panel size means changing the matching numbers in the bake, ray and scene shaders (`10`, `3.`, `4.`, `vec2(1.5,1.8)`).
