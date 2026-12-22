import { readFile } from 'node:fs/promises'
import { Type } from 'typebox'
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { SwatchService } from '../swatches/swatches'
import type { LevelInfo } from '../toolkit3d/level'
import { resolveReadTarget } from '../toolkit3d/io'
import type { ToolDetails, ToolScope } from './tools'

export function lookSwatchTool(swatches: SwatchService, scope: ToolScope): AgentTool<any, ToolDetails> {
  const viewSchema = Type.Object({
    label: Type.String({ description: 'Short label for this viewpoint (e.g. "spawn", "corridor", "closeup", "deep-room")' }),
    query: Type.Optional(Type.String({ description: 'URL query string for this view (e.g. "preview=1&view=corridor")' })),
    click: Type.Optional(Type.String({ description: 'Optional CSS selector to click after load before capturing' })),
    settleMs: Type.Optional(Type.Number({ description: 'Wait time in ms after load (100–6000)' }))
  })
  return {
    name: 'look_at_swatch',
    label: 'Look at swatch / 3D render',
    description:
      'Render a published swatch (by id) OR a workspace HTML/Three.js/WebGL/WebGPU file (by relative path) in a hidden browser window and return live screenshot image(s) plus browser console/shader errors. Use `views` (up to 4 viewpoints in one call, e.g. spawn, corridor, close-up, deeper room) to inspect multi-angle 3D walkthroughs in a single step instead of making repeated single-view calls. Batch your visual fixes into 2–3 holistic passes rather than tweaking one constant per screenshot.',
    parameters: Type.Object({
      id: Type.Optional(Type.String({ description: 'Published swatch id (from publish_swatch)' })),
      path: Type.Optional(Type.String({ description: 'Relative path to an HTML file inside the workspace (e.g. "artifacts/backrooms/index.html")' })),
      version: Type.Optional(Type.Number({ description: 'Optional swatch version (defaults to latest; only used with id)' })),
      width: Type.Optional(Type.Number({ description: 'Viewport width in CSS px (320–2560, default 1280)' })),
      height: Type.Optional(Type.Number({ description: 'Viewport height in CSS px (240–2560, default 720)' })),
      query: Type.Optional(Type.String({ description: 'Optional URL query string for a single capture (e.g. "preview=1&seed=42")' })),
      click: Type.Optional(Type.String({ description: 'Optional CSS selector to click after load (e.g. "#enter-floor") before capturing' })),
      settleMs: Type.Optional(Type.Number({ description: 'Wait time in ms after load for WebGL/WebGPU shaders & CDN scripts (100–6000, default 1600–1800)' })),
      views: Type.Optional(Type.Array(viewSchema, { maxItems: 4, description: 'Optional batch of up to 4 viewpoints to capture in one call (overrides top-level query/click per view)' }))
    }),
    execute: async (_id, params) => {
      const p = params as {
        id?: string
        path?: string
        version?: number
        width?: number
        height?: number
        query?: string
        click?: string
        settleMs?: number
        views?: { label: string; query?: string; click?: string; settleMs?: number }[]
      }
      if (!p.id && !p.path) throw new Error('Provide either a swatch id or a workspace HTML path')
      if (!p.id && !scope.workspace) throw new Error('No workspace is open in this chat — pass a swatch id or open a workspace folder first')

      const viewList = p.views?.length
        ? p.views.slice(0, 4)
        : [{ label: '', query: p.query, click: p.click, settleMs: p.settleMs }]
      const maxSide = viewList.length > 1 ? 1024 : 1568
      const content: AgentToolResult<ToolDetails>['content'] = []

      for (const v of viewList) {
        const common = {
          width: p.width,
          height: p.height,
          query: v.query ?? p.query,
          click: v.click ?? p.click,
          settleMs: v.settleMs ?? p.settleMs,
          maxSide
        }
        let png: Buffer
        let errors: string[]
        let header: string
        if (p.id) {
          const shot = await swatches.snapshotSwatch(p.id, { ...common, version: p.version })
          png = shot.png
          errors = shot.errors
          header = `${v.label ? `[${v.label}] ` : ''}Swatch "${shot.title}" (${shot.format}, v${shot.version}) at ${shot.width}×${shot.height}:`
        } else {
          const shot = await swatches.snapshotWorkspaceHtml(scope.workspace!, p.path!, common)
          png = shot.png
          errors = shot.errors
          header = `${v.label ? `[${v.label}] ` : ''}Workspace HTML "${shot.path}" at ${shot.width}×${shot.height}:`
        }
        const errBlock = errors.length ? `\nConsole errors (${errors.length}):\n${errors.map((e) => `- ${e}`).join('\n')}` : '\nConsole errors: none.'
        const visionNote = scope.vision ? '' : '\n(Active model does not accept images; inspect console diagnostics above.)'
        content.push({ type: 'text', text: `${header}${errBlock}${visionNote}` })
        if (scope.vision) content.push({ type: 'image' as const, data: png.toString('base64'), mimeType: 'image/png' })
      }

      return { content, details: {} as ToolDetails }
    }
  }
}

export function walkTestTool(swatches: SwatchService, scope: ToolScope): AgentTool<any, ToolDetails> {
  return {
    name: 'walk_test',
    label: 'Walk-test a 3D page',
    description:
      'Walk through a first-person 3D page (a workspace HTML file or a published swatch) in a hidden window by holding W and steering off walls, then report distance, places where the player was inside a wall or got stuck, how much of the floor was reached, frame times and console errors. The page must set window.clothWalk = { position: () => ({ x, y, z }), turn: (radians) => { … } } and move on keydown of KeyW. Pass level (the level.json from level_layout) to check walls. Use look_at_swatch for how it looks.',
    parameters: Type.Object({
      path: Type.Optional(Type.String({ description: 'Relative path to an HTML file inside the workspace' })),
      id: Type.Optional(Type.String({ description: 'Published swatch id' })),
      level: Type.Optional(Type.String({ description: 'Relative path to the level.json from level_layout' })),
      start: Type.Optional(Type.String({ description: 'CSS selector of the button that starts the game (waits until it is enabled)' })),
      query: Type.Optional(Type.String({ description: 'Optional URL query string' })),
      seconds: Type.Optional(Type.Number({ description: 'How long to walk (3–60, default 20)' }))
    }),
    execute: async (_id, params) => {
      const p = params as { path?: string; id?: string; level?: string; start?: string; query?: string; seconds?: number }
      let level: LevelInfo | undefined
      if (p.level) {
        const target = await resolveReadTarget(p.level, scope.workspace, scope.extraWorkspaces)
        level = JSON.parse(await readFile(target.absPath, 'utf8')) as LevelInfo
        if (!Array.isArray(level.colliders) || !level.bounds) throw new Error(`'${p.level}' is not a level.json from level_layout`)
      }
      const text = await swatches.walk({ id: p.id, workspace: scope.workspace, path: p.path }, { seconds: p.seconds, start: p.start, query: p.query, level })
      return { content: [{ type: 'text', text }], details: {} as ToolDetails }
    }
  }
}
