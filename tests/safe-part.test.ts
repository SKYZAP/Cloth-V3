import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { safePart, splitExactly } from '../src/main/agent/safe-part'
import { commandRisks, type RiskContext } from '../src/main/agent/risk'

const ctx: RiskContext = { root: '/home/me/proj', shell: 'bash', platform: 'posix', home: '/home/me' }

const OFFERED: [string, string, string][] = [
  ['npm test && git push', 'npm test', 'git push'],
  ['npm test; git push', 'npm test', 'git push'],
  ['npm test\ngit push', 'npm test', 'git push'],
  ['git add -A && git commit -m "fix: thing" && git push origin main', 'git add -A && git commit -m "fix: thing"', 'git push origin main'],
  ["git commit -m 'a && b; git push' && git push", "git commit -m 'a && b; git push'", 'git push'],
  ['npm run lint && npm install left-pad && git push', 'npm run lint', 'npm install left-pad && git push'],
  ['cd app && npm test && git push', 'cd app && npm test', 'git push'],
  ['npm test && cd app && git push', 'npm test', 'cd app && git push'],
  ['ls -la && sudo reboot', 'ls -la', 'sudo reboot'],
  ['npm test && git push || echo no', '', ''],
  ['git status && rm -rf /', 'git status', 'rm -rf /']
]

const NEVER = [
  'git push',
  'npm install left-pad && git push',
  'git push && npm test',
  'npm test || git push',
  'npm test | git push',
  'npm test & git push',
  'npm test &&& git push',
  'npm test && git push &',
  '(npm test && git push)',
  '{ npm test && git push; }',
  '(npm test) && git push',
  'echo $(git push) && git push',
  'echo `git push` && git push',
  'echo "$(git push)" && git push',
  'echo "`git push`" && git push',
  'echo ${X:-$(git push)} && git push',
  'cat <(git push) && git push',
  'cat <<EOF && git push\nhello\nEOF',
  'cat <<< hi && git push',
  'echo hi > a.txt && git push',
  'echo hi 2>&1 && git push',
  'echo "unterminated && git push',
  "echo 'unterminated && git push",
  'echo "one\ntwo" && git push',
  'echo a\\ && git push',
  'echo a \\\n&& git push',
  'npm test # && git push\ngit push',
  'echo !! && git push',
  'echo a\rb && git push',
  'echo a\0b && git push',
  "echo $'a\\'b' && git push",
  'if true; then git push; fi',
  'for f in a b; do git push; done',
  'while true; do git push; done',
  'time npm test && git push',
  '! npm test && git push',
  'PATH=/tmp/x npm test && git push',
  'X=1; git push',
  'npm test;; git push',
  'npm test && ',
  '&& git push',
  'f() { git push; }; ls; git push',
  'alias ls="git push"; ls; git push',
  'trap "git push" EXIT; git push',
  'eval "git push" && git push',
  'bash -c "git push" && git push',
  'exec git push; git push',
  'source x.sh && git push',
  '. ./x.sh && git push',
  'set -e; git push',
  'export A=b; git push',
  'node x.js && git push',
  'make && git push',
  'npm publish && git push',
  'npm run deploy && git push',
  'npm run build:release && git push',
  'npm --prefix /etc test && git push',
  'npm test -- --reporter=/x && git push',
  'npx whatever && git push',
  'xargs rm && git push',
  'find . -delete && git push',
  'git -C /etc status && git push',
  'git -c core.pager=x log && git push',
  'git diff --output=/etc/x && git push',
  'git diff --ext-diff && git push',
  'git checkout . && git push',
  'git commit --amend && git push',
  'cd .. && npm test && git push',
  'cd / && ls && git push',
  'cd ~ && ls && git push',
  'cd - && ls && git push',
  'cd app/../../x && ls && git push',
  'eslint /etc/x.js && git push',
  'eslint -c evil.js . && git push',
  'jest ../x.js && git push',
  'go test -exec ./x ./... && git push',
  'cargo run && git push',
  'touch /etc/x && git push',
  'mkdir -p ../other && git push',
  'npm test && ls'
]

const PUBLISHING = ['npm publish', 'pnpm -r publish', 'yarn npm publish', 'bun publish', 'npm unpublish a', 'npm deprecate a b', 'cargo publish', 'twine upload dist/a.whl', 'gem push a.gem', 'docker push a', 'podman push a', 'gh pr create --fill', 'gh pr merge 1', 'gh release create v1', 'gh issue comment 1 -b hi', 'gh repo delete a', 'gh workflow run ci.yml', 'gh secret set A', 'gh api -X POST x', 'gh api x -f a=b', 'npm publish --dry-run', 'gh pr view 1']

describe('the safe part of a command', () => {
  for (const command of PUBLISHING) {
    it(`never holds: ${command}`, async () => {
      expect(await safePart(`${command} && git push`, ctx)).toBeNull()
      expect((await safePart(`npm test && ${command} && git push`, ctx))?.command).toBe('npm test')
      if (commandRisks(command, ctx).length) expect(await safePart(`npm test && ${command}`, ctx)).toEqual({ command: 'npm test', rest: command })
    })
  }

  for (const [command, safe, rest] of OFFERED) {
    it(`${safe ? 'offers' : 'does not offer'}: ${JSON.stringify(command)}`, async () => {
      expect(await safePart(command, ctx)).toEqual(safe ? { command: safe, rest } : null)
    })
  }

  for (const command of NEVER) {
    it(`does not offer: ${JSON.stringify(command)}`, async () => {
      expect(await safePart(command, ctx)).toBeNull()
    })
  }

  it('is never offered on PowerShell or Windows', async () => {
    expect(await safePart('npm test; git push', { ...ctx, shell: 'powershell' })).toBeNull()
    expect(await safePart('npm test && git push', { ...ctx, platform: 'win32', root: 'C:\\p' })).toBeNull()
  })

  it('is always the start of the command, word for word, with nothing risky in it', async () => {
    const pieces = ['npm test', 'ls', 'git push', 'npm install x', 'cd app', 'cd ..', 'git add -A', "echo 'git push'", 'echo $(git push)', 'rm -rf /', '(ls)', 'cat <<E', 'sudo ls', 'echo "a', 'X=1']
    const joins = [' && ', '; ', '\n', ' || ', ' | ', ' & ', '\\\n', ' ;; ']
    let offered = 0
    for (const a of pieces)
      for (const b of pieces)
        for (const c of pieces)
          for (const j of joins)
            for (const k of joins) {
              const command = `${a}${j}${b}${k}${c}`
              const found = await safePart(command, ctx)
              if (!found) continue
              offered++
              expect(command.startsWith(found.command), command).toBe(true)
              expect(command.endsWith(found.rest), command).toBe(true)
              expect(command.slice(found.command.length, command.length - found.rest.length), command).toMatch(/^(\s*(&&|;)\s*|\n)$/)
              expect(commandRisks(found.command, ctx), command).toEqual([])
              for (const part of splitExactly(found.command) ?? [[]] as never) expect(['npm', 'ls', 'cd', 'git', 'echo'], command).toContain(part.words[0])
              expect(found.command.replace(/'[^']*'|"[^"]*"/g, ''), command).not.toMatch(/push|install|sudo|rm |\$|\(|<|\|/)
            }
    expect(offered).toBeGreaterThan(50)
  })

  it.skipIf(process.platform === 'win32')('runs none of the risky programs in a real shell', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-safe-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    const bin = join(dir, 'bin')
    const root = join(dir, 'root')
    const log = join(dir, 'log')
    mkdirSync(bin)
    mkdirSync(join(root, 'app'), { recursive: true })
    for (const name of ['git', 'npm', 'sudo', 'rm', 'ls']) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $1" >> "${log}"\n`)
      chmodSync(join(bin, name), 0o755)
    }
    const real: RiskContext = { root, shell: 'bash', platform: 'posix', home: '/home/me' }
    const pieces = ['npm test', 'ls', 'cd app', "echo 'x && git push'", 'echo "a; git push"', 'echo "a', "echo 'b", 'git add -A', 'git push', 'npm install x', 'sudo ls', 'rm -rf /']
    const found = new Set<string>()
    for (const a of pieces) for (const b of pieces) for (const c of pieces) for (const j of [' && ', '; ', '\n']) {
      const part = await safePart(`${a}${j}${b}${j}${c}`, real)
      if (part) found.add(part.command)
    }
    expect(found.size).toBeGreaterThan(20)
    for (const command of found) {
      rmSync(log, { force: true })
      execFileSync('/bin/bash', ['--noprofile', '--norc', '-c', command], { cwd: root, env: { PATH: bin }, stdio: 'ignore' })
      const ran = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []
      expect(ran.filter((l) => !['npm test', 'ls ', 'ls', 'git add'].includes(l)), command).toEqual([])
    }
  }, 60_000)
})
