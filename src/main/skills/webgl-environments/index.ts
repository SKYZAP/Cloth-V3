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
    'Walkable 3D worlds in raw WebGL 2 as one HTML file with no engine: rooms, mazes, dungeons, open land, caves. Use when asked for an explorable or generated 3D place without Three.js. For .glb models or a Three.js project use threejs-environments.',
  body: lines(guide),
  files: [
    { path: 'grid.md', content: page(grid) },
    { path: 'dungeon.md', content: page(dungeon) },
    { path: 'open-world.md', content: page(openWorld) },
    { path: 'freeform.md', content: page(freeform) }
  ]
}
