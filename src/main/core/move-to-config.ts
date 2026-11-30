import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'

/*
 * Once, when Cloth starts with the config folder for the first time: the global rules and the skills an older
 * Cloth kept in its data folder move to ~/.cloth/rules and ~/.agents/skills. The old folders stay behind,
 * renamed `<name>.moved`, as a backup.
 */

const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Moves the global rule files; a file already in the new folder wins. */
export function moveRules(from: string, to: string): number {
  if (!existsSync(from) || same(from, to)) return 0
  mkdirSync(to, { recursive: true })
  let moved = 0
  for (const name of readdirSync(from)) {
    if (existsSync(join(to, name))) continue
    cpSync(join(from, name), join(to, name), { recursive: true })
    moved++
  }
  retire(from)
  return moved
}

/**
 * Moves each skill folder. A skill already in the shared folder with the same SKILL.md is left as it is; one with
 * a different SKILL.md comes over as `<name>-cloth` (`renamed` hears about it, so its history follows).
 */
export function moveSkills(from: string, to: string, renamed: (from: string, to: string) => void = () => {}): { moved: string[]; kept: string[] } {
  const out = { moved: [] as string[], kept: [] as string[] }
  if (!existsSync(from) || same(from, to)) return out
  mkdirSync(to, { recursive: true })
  for (const e of readdirSync(from, { withFileTypes: true })) {
    if (!e.isDirectory() || !existsSync(join(from, e.name, 'SKILL.md'))) continue
    let name = e.name
    if (existsSync(join(to, name))) {
      if (read(join(to, name, 'SKILL.md')) === read(join(from, name, 'SKILL.md'))) {
        out.kept.push(name)
        continue
      }
      name = `${e.name.slice(0, 58)}-cloth`
      for (let i = 2; existsSync(join(to, name)); i++) name = `${e.name.slice(0, 56)}-cloth-${i}`
      renamed(e.name, name)
    }
    cpSync(join(from, e.name), join(to, name), { recursive: true })
    out.moved.push(name)
  }
  retire(from)
  return out
}

const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim()
  } catch {
    return null
  }
}

function retire(dir: string): void {
  let target = `${dir}.moved`
  for (let i = 2; existsSync(target); i++) target = `${dir}.moved-${i}`
  try {
    renameSync(dir, target)
  } catch {
    /* in use: it stays, and the next start tries again (files already moved are skipped) */
  }
}
