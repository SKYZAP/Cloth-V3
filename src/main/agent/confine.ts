import { existsSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { absent } from '@shared/failures'

export const DEPENDENCY_DIRS = ['node_modules']

export async function confine(root: string, p: string, opts: { read?: boolean; extraRoots?: string[]; specs?: string | null } = {}): Promise<string> {
  const tryRoot = async (base: string): Promise<string | null> => {
    const rootReal = await realpath(base)
    const abs = isAbsolute(p) ? resolve(p) : resolve(rootReal, p)
    let probe = abs
    const rest: string[] = []
    while (!existsSync(probe)) {
      const parent = dirname(probe)
      if (parent === probe) break
      rest.unshift(probe.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      probe = parent
    }
    const real = join(existsSync(probe) ? await realpath(probe) : probe, ...rest)
    const inside = (a: string, b: string) => {
      const rel = relative(b, a)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    }
    const rootAbs = resolve(base)
    if (!inside(real, rootReal) && !inside(abs, rootReal) && !inside(abs, rootAbs)) return null
    if (!inside(real, rootReal)) {
      if (opts.read && (await throughDependencyLink(rootReal, inside(abs, rootReal) ? abs : resolve(rootReal, relative(base, abs))))) return real
      throw new Error(`"${p}" resolves through a link to a location outside the workspace.`)
    }
    return real
  }
  const primary = await tryRoot(root)
  if (primary !== null) return primary
  if (opts.specs && isAbsolute(p) && existsSync(opts.specs)) {
    const match = await tryRoot(opts.specs)
    if (match !== null) return match
  }
  if (opts.read && opts.extraRoots?.length && isAbsolute(p)) {
    for (const extra of opts.extraRoots) {
      if (!extra?.trim() || !existsSync(extra)) continue
      const match = await tryRoot(extra)
      if (match !== null) return match
    }
  }
  throw new Error(`"${p}" is outside the workspace (${root}). Only files inside the workspace can be accessed.`)
}

async function throughDependencyLink(rootReal: string, abs: string): Promise<boolean> {
  let dir = rootReal
  for (const part of relative(rootReal, abs).split(sep).filter(Boolean)) {
    dir = join(dir, part)
    const st = await lstat(dir).catch(absent(null))
    if (!st) return false
    if (st.isSymbolicLink()) return DEPENDENCY_DIRS.includes(part)
  }
  return false
}
