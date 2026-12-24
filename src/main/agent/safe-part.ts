import { posix } from 'node:path'
import type { SafePart } from '@shared/types'
import { commandRisks, commandRisksResolved, type RiskContext } from './risk'

export interface CommandPart {
  words: string[]
  start: number
  end: number
}

const PLAIN = /[A-Za-z0-9_@%+=:,./~*?[\]^-]/
const IN_QUOTES = /[^\p{Cc}]/u
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'select', 'in', 'function', 'time', 'coproc'])

export function splitExactly(command: string): CommandPart[] | null {
  const parts: CommandPart[] = []
  let words: string[] = []
  let word: string | null = null
  let start = -1
  let end = -1
  let mustFollow = false
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endPart = (): boolean => {
    endWord()
    if (!words.length) return false
    if (KEYWORDS.has(words[0]) || /^[A-Za-z_]\w*(\[.*\])?\+?=/.test(words[0])) return false
    parts.push({ words, start, end })
    words = []
    start = -1
    mustFollow = false
    return true
  }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (c === ' ' || c === '\t') {
      endWord()
      continue
    }
    if (c === '\n') {
      if (start >= 0 && !endPart()) return null
      continue
    }
    if (c === ';') {
      if (command[i + 1] === ';' || !endPart()) return null
      continue
    }
    if (c === '&') {
      if (command[i + 1] !== '&' || command[i + 2] === '&' || !endPart()) return null
      mustFollow = true
      i++
      continue
    }
    if (start < 0) start = i
    if (c === "'" || c === '"') {
      const close = command.indexOf(c, i + 1)
      if (close < 0) return null
      const inner = command.slice(i + 1, close)
      if ([...inner].some((x) => !IN_QUOTES.test(x)) || (c === '"' && /[$`\\!]/.test(inner))) return null
      word = (word ?? '') + inner
      i = close
      end = i + 1
      continue
    }
    if (!PLAIN.test(c)) return null
    word = (word ?? '') + c
    end = i + 1
  }
  if (start >= 0 && !endPart()) return null
  return mustFollow || !parts.length ? null : parts
}

const READERS = new Set(['ls', 'pwd', 'cat', 'head', 'tail', 'wc', 'echo', 'grep', 'which', 'true', 'stat', 'du', 'basename', 'dirname', 'mkdir', 'touch'])
const GIT = new Set(['status', 'diff', 'log', 'show', 'add', 'commit'])
const GIT_FLAG = /^(-A|--all|-a|-m|-am|-s|-u|-q|-n|-b|-\d+|--short|--stat|--oneline|--cached|--staged|--name-only|--porcelain|--)$/
const SCRIPT = /^(test|tests|lint|build|typecheck|type-check|check|format|fmt|coverage|unit|types|tsc|compile)(:(unit|fast|ci|all|types|lint|check|fix|client|server|main|renderer))?$/
const TOOLS = new Set(['vitest', 'jest', 'tsc', 'eslint', 'pytest', 'ruff', 'mypy'])
const CARGO = new Set(['test', 'build', 'check', 'clippy', 'fmt'])
const GO = new Set(['test', 'build', 'vet', 'fmt'])

function harmless(words: string[]): boolean {
  const [name, sub, third] = words
  const args = words.slice(1)
  if (READERS.has(name)) return true
  if (name === 'git') return GIT.has(sub) && args.slice(1).every((a, i) => /^-(m|am)$/.test(args[i]) || (a.startsWith('-') ? GIT_FLAG.test(a) : sub === 'add' || !/[*?[]/.test(a)))
  if (name === 'npm' || name === 'pnpm' || name === 'yarn' || name === 'bun') {
    const script = sub === 'run' ? third : sub
    if (!script || !SCRIPT.test(script)) return false
    return sub === 'run' || script === 'test' ? words.length === (sub === 'run' ? 3 : 2) : false
  }
  if (TOOLS.has(name)) return args.every((a) => /^(run|check|--run|--noEmit|--coverage|-q|-v|-x|[\w./-]*\.(m?[jt]sx?|py))$/.test(a) && !a.startsWith('/') && !a.includes('..'))
  if (name === 'cargo') return CARGO.has(sub) && args.slice(1).every((a) => /^--(release|all|workspace|all-targets|all-features|locked|check|quiet)$/.test(a))
  if (name === 'go') return GO.has(sub) && args.slice(1).every((a) => /^(\.\/\.\.\.|\.\/[\w/-]+|-v|-race|-count=\d+)$/.test(a))
  return false
}

function cdInside(words: string[], cwd: string, root: string): string | null {
  if (words.length !== 2 || !/^[\w./ @+-]+$/.test(words[1]) || words[1].startsWith('-')) return null
  const to = posix.resolve(cwd, words[1])
  const base = posix.resolve(root)
  return to === base || to.startsWith(`${base}/`) ? to : null
}

function startOnly(command: string, parts: CommandPart[], ctx: RiskContext): { safe: SafePart; count: number } | null {
  let count = 0
  let cwd = posix.resolve(ctx.cwd ?? ctx.root)
  for (const part of parts) {
    const to = part.words[0] === 'cd' ? cdInside(part.words, cwd, ctx.root) : null
    if (part.words[0] === 'cd' ? !to : !harmless(part.words)) break
    if (commandRisks(command.slice(0, part.end), ctx).length) break
    cwd = to ?? cwd
    count++
  }
  while (count > 0 && parts[count - 1].words[0] === 'cd') count--
  if (!count || count === parts.length) return null
  return { safe: { command: command.slice(parts[0].start, parts[count - 1].end), rest: command.slice(parts[count].start).trim() }, count }
}

export async function safePart(command: string, ctx: RiskContext): Promise<SafePart | null> {
  if (ctx.shell !== 'bash' || (ctx.platform ?? process.platform) === 'win32') return null
  const parts = splitExactly(command)
  if (!parts || parts.length < 2) return null
  const found = startOnly(command, parts, ctx)
  if (!found) return null
  if ((await commandRisksResolved(found.safe.command, ctx)).risks.length) return null
  return (await commandRisksResolved(found.safe.rest, { ...ctx, unknownCwd: true })).risks.length ? found.safe : null
}
