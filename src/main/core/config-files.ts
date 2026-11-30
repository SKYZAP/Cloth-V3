import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/*
 * The user's own configuration: plain files in ~/.cloth that people read, edit by hand, sync or share, like
 * ~/.claude, ~/.codex and ~/.cursor. Cloth's working data (chats, usage, providers, encrypted secrets,
 * caches) stays in the data folder.
 */

/** Where the config folder and the skills folder are. */
export function configLocations(opts: { dataDir: string; packaged: boolean; env?: NodeJS.ProcessEnv; home?: string }): { configDir: string; skillsDir: string } {
  const env = opts.env ?? process.env
  const home = opts.home ?? homedir()
  // CLOTH_HOME (tests, probes, screenshots) keeps everything in that folder, so nothing touches the real home folder.
  const isolated = !!env.CLOTH_HOME
  const configDir = env.CLOTH_CONFIG_DIR || (isolated ? join(opts.dataDir, 'config') : join(home, opts.packaged ? '.cloth' : '.cloth-dev'))
  // Skills are shared with other tools (the skills CLI, Codex, Cursor…) in ~/.agents/skills.
  const skillsDir = env.CLOTH_SKILLS_DIR || (isolated ? join(opts.dataDir, 'skills') : join(home, '.agents', 'skills'))
  return { configDir, skillsDir }
}

export interface ConfigProblem {
  file: string
  message: string
}

/**
 * Reads and writes the files in the config folder. A file someone breaks by hand keeps its last good content
 * in use, and the problem is listed until it's fixed. Writes are atomic (a temporary file, then a rename).
 */
export class ConfigFiles {
  private written = new Map<string, string>()
  private problems = new Map<string, string>()
  private watchers: FSWatcher[] = []
  private timers = new Map<string, NodeJS.Timeout>()

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true })
  }

  path(name: string): string {
    return join(this.dir, name)
  }

  exists(name: string): boolean {
    return existsSync(this.path(name))
  }

  readText(name: string): string | null {
    try {
      return readFileSync(this.path(name), 'utf8')
    } catch {
      return null
    }
  }

  /** A JSON file's content; `undefined` when it's missing or broken (then the problem is recorded). */
  readJson<T>(name: string): T | undefined {
    const text = this.readText(name)
    if (text === null) {
      this.problems.delete(name)
      return undefined
    }
    if (!text.trim()) {
      this.problems.delete(name)
      return {} as T
    }
    try {
      const value = JSON.parse(stripJsonComments(text)) as T
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('It must hold a JSON object ({ … })')
      this.problems.delete(name)
      return value
    } catch (err) {
      this.problems.set(name, `Couldn't read ${name}: ${err instanceof Error ? err.message : String(err)}. Cloth keeps using the last version that worked.`)
      return undefined
    }
  }

  writeText(name: string, text: string): void {
    const full = this.path(name)
    if (this.readText(name) === text) {
      this.written.set(name, text)
      return
    }
    mkdirSync(dirname(full), { recursive: true })
    const tmp = `${full}.${process.pid}.tmp`
    writeFileSync(tmp, text)
    renameSync(tmp, full)
    this.written.set(name, text)
    this.problems.delete(name)
  }

  writeJson(name: string, value: unknown): void {
    this.writeText(name, `${JSON.stringify(value, null, 2)}\n`)
  }

  remove(name: string): void {
    rmSync(this.path(name), { force: true })
    this.written.delete(name)
  }

  /** Files that couldn't be read, with why. */
  listProblems(): ConfigProblem[] {
    return [...this.problems].map(([file, message]) => ({ file, message }))
  }

  setProblem(name: string, message: string | null): void {
    if (message) this.problems.set(name, message)
    else this.problems.delete(name)
  }

  /**
   * Calls `onChange(name)` when a file in the folder (or in one of `subdirs`) changes by someone else's hand.
   * Cloth's own writes don't count. Changes are gathered for a moment, so an editor's save is one change.
   */
  watch(onChange: (name: string) => void, subdirs: string[] = []): void {
    const fire = (name: string) => {
      clearTimeout(this.timers.get(name))
      this.timers.set(
        name,
        setTimeout(() => {
          this.timers.delete(name)
          if (this.written.has(name) && this.readText(name) === this.written.get(name)) return
          this.written.delete(name)
          onChange(name)
        }, 150)
      )
    }
    const on = (prefix: string, dir: string) => {
      mkdirSync(dir, { recursive: true })
      try {
        const w = watch(dir, (_event, file) => {
          if (!file || file.endsWith('.tmp')) return
          fire(prefix ? `${prefix}/${file.toString()}` : file.toString())
        })
        w.on('error', () => {})
        w.unref()
        this.watchers.push(w)
      } catch {
        /* a folder that can't be watched just isn't live-reloaded */
      }
    }
    on('', this.dir)
    for (const sub of subdirs) on(sub, this.path(sub))
  }

  close(): void {
    for (const w of this.watchers) w.close()
    this.watchers = []
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }
}

/** JSON with // and /* comments and trailing commas (as VS Code's settings files allow) as plain JSON. */
export function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++
      i++
    } else out += c
  }
  return dropTrailingCommas(out)
}

function dropTrailingCommas(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      out += c
      if (c === '\\') out += text[++i] ?? ''
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    if (c === ',' && /^\s*[}\]]/.test(text.slice(i + 1))) continue
    out += c
  }
  return out
}
