import type { BuiltinSkill } from '../builtin'
import dungeon from './dungeon.md?raw'
import freeform from './freeform.md?raw'
import grid from './grid.md?raw'
import guide from './guide.md?raw'
import openWorld from './open-world.md?raw'
import shared from './shared.md?raw'

const lines = (text: string) => text.replaceAll('\r\n', '\n')

const parts = new Map(
  lines(shared)
    .split(/^=== /m)
    .slice(1)
    .map((part) => {
      const end = part.indexOf('\n')
      return [part.slice(0, end), part.slice(end + 1).trim()] as const
    })
)

const page = (text: string) =>
  lines(text).replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const part = parts.get(name)
    if (!part) throw new Error(`shared.md has no part called ${name}`)
    return part
  })

export const WEBGL_ENVIRONMENTS_SKILL: BuiltinSkill = {
  name: '3d-webgl-environments',
  description:
    'Build a realistic first-person 3D world of any kind in raw WebGL 2 as one HTML file, with no engine or asset files. Covers closed places (offices, corridors, mazes, stations, pools), procedural dungeons with a start, goal, lock and key, open worlds without an end (hills, deserts, snow, islands, cities, day and night), and freeform shapes (caves, floating islands, organic spaces), each as a complete starting page with light, water or weather, movement, sound and a walking test. Use when the user asks for a walkable, explorable or procedurally generated 3D environment without Three.js, or for WebGL directly. For imported .glb models or an existing Three.js project use threejs-environments.',
  body: lines(guide),
  files: [
    { path: 'grid.md', content: page(grid) },
    { path: 'dungeon.md', content: page(dungeon) },
    { path: 'open-world.md', content: page(openWorld) },
    { path: 'freeform.md', content: page(freeform) }
  ]
}
