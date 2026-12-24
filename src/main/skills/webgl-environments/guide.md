# Walkable 3D worlds in raw WebGL 2

Build a realistic first-person place as one HTML file with no engine, models, image files or sound files: the graphics card makes everything at load. It can be any kind of place: a corridor, a dungeon, a cave, an island, a desert without an end, a city, or something that could not exist.

**Use `threejs-environments` instead** when the scene needs imported `.glb` models, animated characters, physics with moving objects, or an existing Three.js project. Never mix the two in one page.

## 1. Choose the foundation

What the ground and walls are made of decides everything after it. Answer these in order and stop at the first yes.

1. Are there overhangs, tunnels, arches or land with nothing under it? → `freeform.md`
2. Is there a sky, or land that goes on? → `open-world.md`
3. Everything else, with flat floors and straight walls → `grid.md`. If it has separate rooms with a purpose, a start or a goal, add `dungeon.md`

| File | Holds | Light | Size |
|---|---|---|---|
| `grid.md` | Floor plan of 30 cm cells: hallways, mazes, strange rooms, water, live ray tracing | Traced once at load, or live | 48 m, repeats without a seam |
| `dungeon.md` | A planner to swap into `grid.md`: rooms, corridors, start, goal, lock, key | Same page | 48 m with an edge |
| `open-world.md` | Land from a height function: hills, dunes, snow, islands, city streets, plants, ruins, sea, day and night | Sun with shadows, sky and haze | No end |
| `freeform.md` | One field for any shape: caves, floating islands, organic and curved places | Baked per point while the land is made | No end |

**Load one file** with `skill_use` and its name (two for a dungeon). Each is a complete page whose code blocks join, in order, and run unmodified. Get that page running first, then change it.

## 2. Places that are not in the table

Start from the nearest foundation and change the few things that make the place different.

| Place | Start from | Change |
|---|---|---|
| Forest, moor, farmland, beach | `open-world.md` | One entry in `WORLDS`; tree share, sea level, hour |
| Another planet, the Moon | `open-world.md` | Black or colored `zenith` and `haze`, no plants, craters in `height`, weaker gravity in `update` |
| Town, village, base camp | `open-world.md` | More box shapes in `builds`; keep the `city` streets or set houses beside the paths |
| Canyon, mine with a sky | `open-world.md` for wide ones, `freeform.md` for ones with overhangs | Stepped `height`, or an open top on the field |
| Under water | `open-world.md` | Camera below `sea`, thick blue-green fog, light lines on the ground, slow movement in every direction |
| Space station, ship, submarine | `grid.md` + `dungeon.md` | A metal entry in `LOOKS`, door frames every 3 m, windows onto a black sky |
| Sewer, metro, bunker | `grid.md` | Long halls, water, arches |
| Temple, cathedral, great hall | `grid.md` | Raise `h` to 4.5, use the `vault` and `crypt` rooms; for higher ceilings use boxes in `open-world.md` |
| Tower, shaft, many floors | `grid.md` | "More storeys" in its section 3 |
| Inside a creature, dream space | `freeform.md` | Smooth walls, ribs along the links, warm light through the skin |
| Asteroids, small round planets | `freeform.md` | Round solids in `field`, gravity along the field |
| Race track, river, railway | `open-world.md` | One long path that `height` blends toward, and a vehicle in `update` |

**Two kinds of place in one world** (a dungeon under a hill, a house you can enter): keep one page and one camera, and give each place its own `height`/`field`/`map`, its own draw function and its own `update`. Join them at a door or a dark passage where neither can see the other, and swap there. Never try to draw both at once.

## 3. Rules for every world

**Shape**
- **One source of truth.** The function or grid that makes the walls also answers collisions, light and tests. Two descriptions of the same wall always drift apart.
- **Everything comes from a seed.** The same seed gives the same place. In worlds without an end, take random numbers from the position (`hash(i, j)`), never from a running counter, or land changes when the player comes back.
- **Prove that every place can be reached.** Lay out the paths first and grow the world around them, then test it: flood the floor plan, or walk every path. Looking at it is not a test.
- **Change the scale on purpose.** Squeeze, then open. Something small beside something huge. A world where every room or hill has the same size feels generated.
- **Repeat with a reason.** Deal special places like cards so none returns too soon. Vary a set by at least two things at once: size and shape, or light and clutter.
- **Give a reason to walk:** a landmark, a light at the end, a sound.

**Picture**
- **Light first.** Plain shapes with believable light look more real than detailed shapes with flat light. Indoors that means bounced light, outdoors sun against blue shade and haze, underground a few lamps and real darkness.
- Real sizes: eye 1.6–1.65 m, door 2.1 m, storey 2.7–3.3 m, step 0.15–0.18 m, street 7–14 m, tree 6–20 m. Wrong sizes are the most common reason a place looks like a toy.
- **Wear, stains and color drift come from world position**, at two or three sizes, so repeats never line up.
- Mood comes from light, sound and what is missing, not from more objects.
- Study photographs of the real thing and write down 4–6 traits. Then design your own place from the traits. Do not copy a known game, film set or photograph.

**Speed**
- 60 frames per second on a laptop. Lower the resolution before the light.
- Worlds without an end are built in pieces, a few milliseconds per frame, nearest first, and thrown away behind the player. Fog must hide the place where the pieces stop.
- Draw relative to the camera, or things shake a few kilometers from the start.
- `Math.hypot`, `Math.pow` and small arrays are slow inside functions called a million times. Use `Math.sqrt` and plain numbers there.

**Player**
- Pointer lock can be refused (sandboxed pages): keep drag-to-look. Respect `prefers-reduced-motion`. Start sound only from a click. No fast full-screen flashes.
- Never trap the player: every pit has a way out, and every fall ends somewhere safe.

## 4. Order of work

1. **References**, traits, and one sentence on how the place should feel.
2. **Foundation** from section 1. Run its page unmodified.
3. **Layout:** change the settings table first, then the shapes. Look at a map of several seeds.
4. **Light and air**, before any detail.
5. **Surfaces**, then **things that stand in it**.
6. **Movement and sound.**
7. **Look, fix, repeat:** 2–3 passes.

## 5. Check it

Every page answers the same address settings: `?seed=`, `?preview=1` (no menu), `?view=` for a camera spot, `?torch=1`. Keep them when you change a page.

1. **Look at four views in one call:** `look_at_swatch({ path: "index.html", views: [{ label: "spawn", query: "preview=1" }, { label: "far", query: "preview=1&view=vista" }, …], settleMs: 6000 })`. The view names are at the end of each file. Take at least three seeds: one good seed proves nothing.
2. **Name every defect, then fix them together.** Look for repeats in rows, flat light, wrong sizes, seams, a hard edge in the distance, and a look too close to a known game.
3. **Walk:** `walk_test({ path: "index.html", start: "#go", seconds: 30 })` presses real keys and reports stuck spots, frame times and errors. `walkTest()` in a browser console walks 300 simulated seconds in a moment: the count of steps inside a wall and `glError` must be 0. If you have no browser, say that this check was not run.
4. **Speed:** test one open copy at a time. Two pages share the graphics card and both look slow.
5. Stop when a fresh look finds nothing on the list.
