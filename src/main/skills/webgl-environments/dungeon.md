# Dungeon planner

A second planner for the page in `grid.md`: separate rooms joined by corridors, with a start, a goal, a lock and a key. Use it for dungeons, tombs, bunkers, prisons, space stations and any place that is a series of rooms with a purpose, not a maze to be lost in.

1. Take the page from `grid.md` and **replace the planner block** in section 3 (the one that starts with `const LAYOUT`) with the block below. Keep the setup before it and the finish after it.
2. Set the look: change `LOOKS.office` at the end of the `LOOKS` line to `LOOKS.stone`, or add your own entry.

## What makes a dungeon work

- **Plan the walk before the walls.** Start, first choice, key, locked door, goal. Then place rooms to serve it.
- **Loops matter more than size.** Links only along the shortest tree mean walking back every time. `loops` opens a few more.
- **Prove the lock on the cells, not on the graph.** Corridors cross and make shortcuts the graph knows nothing about. The code floods the real floor with the goal's doors shut, and only then chooses a goal that cuts nothing else off and a key as far as possible from both.
- **One idea per room.** A hall of pillars, a round room, a cross, a crypt. Players remember rooms by shape, so do not use one twice in a row.
- **Light tells where to go.** Doors in light, treasure in light, danger at the edge of it. The planner gives every room one lamp that always works; corridors may be dark if the end is lit.
- Difficulty follows distance: `room.far` is the number of steps from the start. Use it to choose enemies, traps and rewards.

| `DUNGEON` | Does | Try |
|---|---|---|
| `rooms` | Most rooms to place | 14; above 20 the map is full |
| `size` | Smallest and largest side, in 30 cm cells | `[9, 25]` |
| `gap` | Least rock between rooms, in cells | 4 |
| `loops` | Share of extra links | 0.25; 0 is a tree |

`dungeon` holds the result: `rooms` (`x`, `z`, `w`, `d` in cells, `kind`, `far`), `start`, `goal`, `key` (room numbers) and `doors` (the cells to block until the key is found).

**Making the lock real:** add `locked` to `passable` as `!(shut && doors.has(i))`, draw a gate at those cells, and put the key where `dungeon.key` points. When the player comes within a meter of the key, set `shut = false` and hide both. The light needs no new trace if the gate is made of bars.

```js
const DUNGEON = { rooms: 14, size: [9, 25], gap: 4, loops: 0.25 }, dungeon = { rooms: [], start: 0, goal: 0, key: 0, doors: new Set() };
const HALLS = [
  { name: 'plain', f: () => 0 },
  { name: 'pillars', f: (a, b, w, d) => (w > 11 && d > 11 && a % 5 > 2 && b % 5 > 2 && a > 2 && b > 2 && a < w - 3 && b < d - 3 ? FULL : 0) },
  { name: 'round', f: (a, b, w, d) => (Math.hypot((a - (w - 1) / 2) / (w / 2), (b - (d - 1) / 2) / (d / 2)) > 1.06 ? FULL : 0) },
  { name: 'cross', f: (a, b, w, d) => (Math.min(a, w - 1 - a) < w * 0.24 && Math.min(b, d - 1 - b) < d * 0.24 ? FULL : 0) },
  { name: 'crypt', f: (a, b, w, d) => (w < 12 && d < 12 ? 0 : a % 6 === 5 && a < w - 2 && a > 1 ? (b % 6 > 4 ? FULL : arch(Math.abs((b % 6) - 2), 2.9, 1.7, 2.6)) : 0) },
  { name: 'low walls', f: (a, b, w, d) => (a > 2 && a < w - 3 && b > 2 && b < d - 3 && (b % 6 === 4 || (a === (w >> 1) && b % 6 > 3)) && a % 9 > 1 ? low(0.9) : 0) }
];
{
  const { rooms } = dungeon, side = () => DUNGEON.size[0] + Math.floor((rnd() ** 1.5) * (DUNGEON.size[1] - DUNGEON.size[0] + 1)), mid = (r) => [r.x + (r.w >> 1), r.z + (r.d >> 1)]; let lastKind = -1;
  for (let q = 0; q < 900 && rooms.length < DUNGEON.rooms; q++) {
    const r = { x: pick(M) * K + 1 + pick(3), z: pick(M) * K + 1 + pick(4), w: side(), d: side(), kind: 0, far: 0 }, g = DUNGEON.gap; if (r.x < 3 || r.z < 3 || r.x + r.w > N - 3 || r.z + r.d > N - 3 || rooms.some((o) => r.x < o.x + o.w + g && o.x < r.x + r.w + g && r.z < o.z + o.d + g && o.z < r.z + r.d + g)) continue;
    do r.kind = pick(HALLS.length); while (r.kind === lastKind); lastKind = r.kind; rooms.push(r); for (let b = 0; b < r.d; b++) for (let a = 0; a < r.w; a++) put(r.x + a, r.z + b, HALLS[r.kind].f(a, b, r.w, r.d));
  }
  const inside = (x, z, o) => rooms.findIndex((r) => x >= r.x - o && x < r.x + r.w + o && z >= r.z - o && z < r.z + r.d + o), dig = (x, z) => { if (inside(x, z, 0) >= 0) { if (!passable(cell(x, z))) put(x, z, 0); } else if (inside(x, z, 1) >= 0) { if (map[cell(x, z)] === FULL) put(x, z, DOOR); } else put(x, z, 0); };
  const corridor = (p, q) => { let [x, z] = mid(rooms[p]); const [x1, z1] = mid(rooms[q]), w = 3 + pick(3), first = rnd() < 0.5, step = (dx, dz) => { for (let a = 0; a < w; a++) dig(dz ? x + a - (w >> 1) : x, dz ? z : z + a - (w >> 1)); x += dx; z += dz; }; for (const v of first ? [0, 1] : [1, 0]) { if (v) while (z !== z1) step(0, Math.sign(z1 - z)); else while (x !== x1) step(Math.sign(x1 - x), 0); for (let b = 0; b < w; b++) for (let a = 0; a < w; a++) dig(x + a - (w >> 1), z + b - (w >> 1)); } };
  const apart = (p, q) => { const [a, b] = mid(rooms[p]), [c, d] = mid(rooms[q]); return Math.abs(a - c) + Math.abs(b - d); }, joined = [0], links = [];
  while (joined.length < rooms.length) { let best = null; for (const p of joined) for (let q = 0; q < rooms.length; q++) if (!joined.includes(q) && (!best || apart(p, q) < best[2])) best = [p, q, apart(p, q)]; links.push(best); joined.push(best[1]); }
  for (let p = 0; p < rooms.length; p++) for (let q = p + 1; q < rooms.length; q++) if (!links.some(([a, b]) => (a === p && b === q) || (a === q && b === p)) && apart(p, q) < 60 && rnd() < DUNGEON.loops) links.push([p, q]); for (const [p, q] of links) corridor(p, q);
  const doorsOf = (r) => { const s = new Set(); for (let b = -1; b <= r.d; b++) for (let a = -1; a <= r.w; a++) if ((a < 0 || b < 0 || a === r.w || b === r.d) && passable(cell(r.x + a, r.z + b))) s.add(cell(r.x + a, r.z + b)); return s; };
  const steps = (from, shut) => { const four = [[1, 0], [-1, 0], [0, 1], [0, -1]], body = [[0, 0], [1, 0], [0, 1], [1, 1]], ok = (i) => body.every(([a, b]) => { const c = cell(i % N + a, Math.floor(i / N) + b); return passable(c) && !shut.has(c); }), far = new Int32Array(N * N).fill(-1), r = rooms[from], q = []; for (let b = 0; b < r.d && !q.length; b++) for (let a = 0; a < r.w && !q.length; a++) { const c = cell(r.x + a, r.z + b); if (ok(c)) { far[c] = 0; q.push(c); } } for (const h of q) for (const [a, b] of four) { const c = cell(h % N + a, Math.floor(h / N) + b); if (far[c] < 0 && ok(c)) { far[c] = far[h] + 1; q.push(c); } } return rooms.map((o) => { let best = -1; for (let b = 0; b < o.d; b++) for (let a = 0; a < o.w; a++) { const v = far[cell(o.x + a, o.z + b)]; if (v >= 0 && (best < 0 || v < best)) best = v; } return best; }); };
  const none = new Set(), open0 = steps(0, none); dungeon.start = open0.indexOf(Math.max(...open0)); const far = steps(dungeon.start, none); rooms.forEach((r, i) => { r.far = far[i]; });
  for (const g of rooms.map((_, i) => i).sort((a, b) => far[b] - far[a])) { if (g === dungeon.start) continue; const doors = doorsOf(rooms[g]), left = steps(dungeon.start, doors); if (left[g] >= 0 || left.some((v, i) => i !== g && v < 0)) continue; const away = steps(g, none); let best = -1; rooms.forEach((_, i) => { const v = i === g || i === dungeon.start ? -1 : Math.min(left[i], away[i]); if (v > best) { best = v; dungeon.key = i; } }); Object.assign(dungeon, { goal: g, doors }); break; }
  const show = (r) => ({ k: r.kind, x: (r.x + r.w / 2) * C, z: (r.z + r.d / 2) * C, w: r.w * C, d: r.d * C }); placed.push(...[dungeon.goal, dungeon.key, dungeon.start].map((i) => show(rooms[i]))); if (rooms[+Q.get('room')] && Q.has('room')) placed.unshift(show(rooms[+Q.get('room')])); for (const r of rooms) for (let b = 0; b < r.d; b += 3) for (let a = 0; a < r.w; a += 3) main[bay(Math.floor((r.x + a) / K), Math.floor((r.z + b) / K))] = 1;
  for (const r of rooms) { let best = null; for (let j = Math.floor(r.z / K); j * K < r.z + r.d; j++) for (let i = Math.floor(r.x / K); i * K < r.x + r.w; i++) { const x = i * K + 4, z = j * K + 4; if (x < r.x || x + 2 > r.x + r.w || z < r.z || z + 4 > r.z + r.d) continue; let far = Math.hypot(x - mid(r)[0], z - mid(r)[1]); for (let b = 0; b < 4; b++) for (let a = 0; a < 2; a++) if (map[cell(x + a, z + b)]) far += 50; if (!best || far < best[1]) best = [bay(i, j), far, x, z]; } if (best) { main[best[0]] = 3; box(best[2], best[3], best[2] + 1, best[3] + 3); } }
  const home = rooms[dungeon.start], free = []; for (let b = 1; b < home.d - 1; b++) for (let a = 1; a < home.w - 1; a++) if ([-1, 0, 1].every((v) => [-1, 0, 1].every((u) => passable(cell(home.x + a + u, home.z + b + v))))) free.push([home.x + a, home.z + b]); const [bx, bz] = free[free.length >> 1] || mid(home), out = [...doorsOf(home)][0] || 0; begin = { x: (bx + 0.5) * C, z: (bz + 0.5) * C, yaw: Math.atan2((out % N) - bx, bz - Math.floor(out / N)) };
}
```

## Check it

- `?room=0`, `?room=1` and so on with `view=room` show one room. Without `room`, `view=room` shows the goal.
- Draw the plan as a small picture over ten seeds, with the start, key and goal marked. Look for corridors that run beside a room, and for a key that sits right next to the start.
- With the goal's doors shut, a flood from the start must reach the key and must not reach the goal. Test that on many seeds, not one.

## Other planners for the same page

| Place | Planner |
|---|---|
| Station, bunker | One wide spine first, then rooms on both sides of it |
| Tower or prison | The same small plan on each floor with one change per floor; stairs in the same bay |
| Rough cavern | Fill 45% of cells at random, then five times: a cell is rock if five of its nine neighbors are. The finish step joins the pieces |
| Hedge maze, sewer | The maze of `grid.md` with `rooms: 0`; for hedges use low walls |
| Hand-made level | Rows of text, one letter per bay, read into `put` |
