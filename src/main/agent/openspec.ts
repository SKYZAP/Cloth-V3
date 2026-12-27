import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPENSPEC_STEP_LABEL, OPENSPEC_STEPS, type OpenSpecRun, type OpenSpecStep } from '@shared/types'
import { isMissing, warn } from '@shared/failures'

export const OPENSPEC_SECTION = 'openspec'

export function newOpenSpecRun(waitAfterPropose = false): OpenSpecRun {
  return { step: 'setup', change: null, waitAfterPropose, tasks: null, pr: null, startedAt: Date.now() }
}

export interface CliResult {
  code: number | null
  stdout: string
  stderr: string
}

const MAX_OUT = 20_000
const clip = (s: string) => (s.length > MAX_OUT ? `${s.slice(0, MAX_OUT)}\n… (${s.length - MAX_OUT} more characters)` : s)

let homes: string[] = []

export function setOpenSpecHomes(dirs: string[]): void {
  homes = dirs
}

const entryIn = (home: string) => join(home, 'node_modules', '@fission-ai', 'openspec', 'bin', 'openspec.js')

export function bundledOpenSpec(): { home: string; entry: string; version: string | null } | null {
  for (const home of homes) {
    const entry = entryIn(home)
    if (!existsSync(entry)) continue
    let version: string | null = null
    try {
      version = (JSON.parse(readFileSync(join(home, 'node_modules', '@fission-ai', 'openspec', 'package.json'), 'utf8')) as { version?: string }).version ?? null
    } catch (err) {
      if (!isMissing(err)) warn('reading the OpenSpec version', err)
    }
    return { home, entry, version }
  }
  return null
}

export function runOpenSpec(cwd: string, args: string[], signal?: AbortSignal, timeoutMs = 5 * 60_000): Promise<CliResult> {
  const bundled = bundledOpenSpec()
  if (bundled) {
    return new Promise((resolve) => {
      execFile(process.execPath, [bundled.entry, ...args], { cwd, signal, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1', FORCE_COLOR: '0' } }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null
        resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: clip(String(stdout)), stderr: clip(String(stderr || (e && typeof e.code !== 'number' ? e.message : ''))) })
      })
    })
  }
  return new Promise((resolve) => {
    const win = process.platform === 'win32'
    const quoted = win ? args.map((a) => (/^[\w./:=@-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)) : args
    execFile(win ? 'openspec.cmd' : 'openspec', quoted, { cwd, signal, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, shell: win, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null
      if (e && (e.code === 'ENOENT' || /not recognized|not found/i.test(String(stderr)))) {
        resolve({ code: 127, stdout: '', stderr: "Cloth's copy of the openspec CLI is missing (in development, run `npm run sidecars`), and there is none on the PATH. Tell the person; don't install it yourself." })
        return
      }
      resolve({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: clip(String(stdout)), stderr: clip(String(stderr)) })
    })
  })
}

export function openspecSection(run: OpenSpecRun | null | undefined, folder: string | null): string | null {
  if (!run || run.step === 'done') return null
  const initialised = !!folder && existsSync(join(folder, 'openspec'))
  const where = `Now: ${OPENSPEC_STEP_LABEL[run.step]} (step ${OPENSPEC_STEPS.indexOf(run.step as Exclude<OpenSpecStep, 'done'>) + 1} of ${OPENSPEC_STEPS.length})${run.change ? `, change \`${run.change}\`` : ''}${run.tasks ? `, tasks ${run.tasks.done} of ${run.tasks.total}` : ''}.`
  const gate = run.waitAfterPropose
    ? run.proposalApproved
      ? 'The person has read the proposal: go on from Apply.'
      : 'The person asked to read the proposal first. Once it validates, report step "apply" with `openspec_step`: that pauses the run for them. Carry on when they reply.'
    : 'Do not stop for the person between steps. Stop only when a check still fails after two rounds of fixes, or when you need a decision only they can make (ask it with `ask_user`).'
  return [
    '## Mode: OpenSpec (automated)',
    'Take the request from proposal to a committed branch with OpenSpec, on your own. Run the CLI with the `openspec` tool (pass its arguments; add `--json` where the command supports it). Report each step with `openspec_step` when you start it, and with step "done" at the very end. Keep your own messages short: the step cards show the progress.',
    where,
    gate,
    '',
    `1. Set up: \`openspec --version\` (Cloth ships the CLI; never install it yourself). ${initialised ? 'The folder already has openspec/.' : 'The folder has no openspec/ yet: run `openspec init --tools none`.'}`,
    '2. Propose: read what exists (`openspec list --specs --json`, `openspec show <spec> --json`) and map the code the request touches: yourself when it is a handful of files, with read-only agents (`task`, access reader) for wider changes. Pick a short kebab-case change name and run `openspec new change <name> --description "<one line>" --json`. Get every artifact’s instructions at once, as parallel calls in one turn (`openspec instructions <artifact> --change <name> --json` for proposal, design, specs and tasks), then write them: proposal.md (why and what), design.md (how), the spec deltas under specs/ (## ADDED / MODIFIED / REMOVED Requirements, each with scenarios; quote any exact text or format from the request word for word), and tasks.md (a numbered checklist).',
    '3. Validate: `openspec validate <name> --strict --json`. Fix every finding and run it again. After two rounds of fixes that still fail, stop and tell the person what fails.',
    '4. Apply: work through tasks.md in order (`openspec instructions apply --change <name> --json`, `openspec status --change <name> --json`). Hand tasks to agents with `task` (access writer, or operator when it must run commands; the cheapest reasoning level that gets it right), independent tasks in parallel. Tick a task in tasks.md only after checking its result. After each batch, report step "apply" with `tasks` {done, total}.',
    '5. Verify: run the project\'s tests and build, run a check (`task` with kind check) to try to break the change, and validate again with --strict only if the artifacts changed since the last passing validation. For every exact text or format the request or the spec gives (messages, printed lines, exit codes, files), trigger it through the real entry point yourself and compare everything that comes out, errors included, with the wording in the request: any difference is a proven failure, even when the tests pass. Fix what is proven, at most two rounds.',
    '6. Archive: `openspec archive <name> -y --json` (it merges the spec deltas into openspec/specs).',
    '7. Ship: if the folder is a git repository, create the branch `openspec/<name>` with shell commands and commit everything there with a message taken from the proposal. Do not push and do not open a pull request: the person reviews the branch and decides. Only when the person asked for a pull request in this chat, push the branch and open one with `gh pr create` (title from the proposal, the proposal as the body), never merge it, and report its URL as `pr`. Without git, leave the changes in place.',
    'Finish with `openspec_step` step "done" and a summary: what changed, what was checked, the branch it is on (or the pull request, if one was asked for), and anything left open.'
  ].join('\n')
}

export function pausesBeforeApply(run: OpenSpecRun | null | undefined): boolean {
  return !!run && run.waitAfterPropose && !run.proposalApproved
}
