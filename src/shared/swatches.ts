export type SwatchFormat = 'html' | 'react' | 'mermaid' | '3d' | 'markdown' | 'svg' | 'mockup'

export const SWATCH_KIND: Record<SwatchFormat, string> = { html: 'Page', react: 'App', mermaid: 'Diagram', '3d': '3D model', markdown: 'Document', svg: 'Image', mockup: 'Mockup' }

export interface SwatchPatch {
  old: string
  new: string
}

export interface Swatch {
  id: string
  title: string
  format: SwatchFormat
  sessionId: string | null
  createdAt: number
  updatedAt: number
  version: number
  bytes: number
  boards?: number
}

export interface SwatchLink {
  label: string
  url: string
  kind: 'local' | 'lan' | 'tailscale' | 'other'
}

export interface SwatchServerStatus {
  running: boolean
  port: number
  network: boolean
  error: string | null
}

export interface SwatchTrace {
  id: string
  title: string
  version: number
  format: SwatchFormat
  boards?: { name: string; title: string }[]
}

export interface MockupTweak {
  key: string
  label: string
  kind: 'enum' | 'boolean' | 'range' | 'color'
  options?: string[]
  min?: number
  max?: number
  step?: number
  default: string | number | boolean
}

export interface MockupBoard {
  name: string
  title: string
  width: number
  height: number
  interactive: boolean
  tweaks: MockupTweak[]
}

export interface MockupInfo {
  id: string
  version: number
  versions: number[]
  boards: MockupBoard[]
  design: string | null
}

export const BOARD_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

export const BOARD_MIN = 200
export const BOARD_MAX = 4000

export function tweakValues(board: Pick<MockupBoard, 'tweaks'>, set: Record<string, unknown> = {}): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const t of board.tweaks) {
    const v = set[t.key]
    out[t.key] = typeof v === typeof t.default && (t.kind !== 'enum' || (t.options ?? []).includes(v as string)) ? (v as string | number | boolean) : t.default
  }
  return out
}

export type SwatchEvent = { type: 'changed'; id: string | null } | { type: 'status'; status: SwatchServerStatus } | { type: 'thumbs'; id: string }

export function swatchFileName(s: Pick<Swatch, 'title' | 'format'>): string {
  const base = s.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'swatch'
  const ext =
    s.format === 'markdown'
      ? 'md'
      : s.format === 'mockup'
        ? 'json'
        : s.format === 'react'
          ? 'tsx'
          : s.format === 'mermaid'
            ? 'mmd'
            : s.format === '3d'
              ? 'sculta'
              : s.format
  return `${base}.${ext}`
}
