import { TOOL_PACKS } from '@shared/tool-packs'
import type { Ctx } from '../core/context'
import type { SettingsService } from '../core/settings'

export const PACK_SKILLS: Record<string, readonly string[]> = {
  '3d': ['3d-modeling', 'threejs-environments', '3d-game-toolkit', '3d-webgl-environments']
}

const MOVED_KEY = 'migrated.optionalPacks'

export function packOfSkill(name: string): string | null {
  return Object.entries(PACK_SKILLS).find(([, names]) => names.includes(name))?.[0] ?? null
}

export function keepUsedPacksOn(ctx: Pick<Ctx, 'db' | 'kv'>, settings: Pick<SettingsService, 'get' | 'update'>, skillsInUse: string[] = []): string[] {
  if (ctx.kv.get<boolean>(MOVED_KEY, false)) return []
  const chosen = settings.get().toolPacks ?? {}
  const used = ctx.db.prepare("SELECT 1 FROM usage_events WHERE kind = ? AND name = ? LIMIT 1")
  const ran = ctx.db.prepare('SELECT 1 FROM skill_runs WHERE skill_name = ? LIMIT 1')
  const on = TOOL_PACKS.filter((p) => p.optional && chosen[p.id] === undefined)
    .filter((p) => (PACK_SKILLS[p.id] ?? []).some((s) => skillsInUse.includes(s) || used.get('skill', s) || ran.get(s)) || p.tools.some((t) => used.get('tool', t)))
    .map((p) => p.id)
  if (on.length) settings.update({ toolPacks: { ...chosen, ...Object.fromEntries(on.map((id) => [id, true])) } })
  ctx.kv.set(MOVED_KEY, true)
  return on
}
