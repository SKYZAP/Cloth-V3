import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from '@earendil-works/pi-ai'
import { registerFauxProvider } from '@earendil-works/pi-ai/compat'
import type { ToolTrace } from '../src/shared/types'
import { git } from '../src/main/panel/git'
import { jobReportMessage } from '../src/main/agent/chat'
import { makeServices } from './helpers'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

let faux: ReturnType<typeof registerFauxProvider> | null = null
afterEach(() => {
  faux?.unregister()
  faux = null
})

function setup(opts: { root?: string } = {}) {
  const env = makeServices()
  const root = opts.root ?? mkdtempSync(join(tmpdir(), 'cloth-job-'))
  if (!opts.root) writeFileSync(join(root, 'config.txt'), 'port=4242\n')
  const provider = env.services.providers.create({ name: 'faux', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' })
  const session = env.services.chat.create({ model: { providerId: provider.id, modelId: 'faux-1' }, workspace: root, permissions: 'manual', subagents: true, knowledgeEnabled: false, skillsEnabled: false, customTools: false })
  env.services.chat.wakeDelayMs = 30
  faux = registerFauxProvider({ api: 'openai-completions', provider: 'faux' })
  return { ...env, root, session }
}

async function repo() {
  const root = mkdtempSync(join(tmpdir(), 'cloth-job-git-'))
  const g = (...args: string[]) => git(root, ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
  await g('init', '-q', '-b', 'main')
  await g('config', 'core.autocrlf', 'false')
  writeFileSync(join(root, 'app.txt'), 'one\n')
  await g('add', '-A')
  await g('commit', '-q', '-m', 'start')
  return root
}

const text = (ctx: TranscriptContext) => JSON.stringify(ctx.messages)
const isJob = (ctx: TranscriptContext) => text(ctx).includes('You are a background job')
const lastUser = (ctx: TranscriptContext) => JSON.stringify(ctx.messages.filter((m) => m.role === 'user').at(-1) ?? '')
const toolNames = (ctx: TranscriptContext) =>
  (ctx.messages as unknown as { role: string; toolsAdded?: { name: string }[] }[]).filter((m) => m.role === 'system').flatMap((m) => (m.toolsAdded ?? []).map((t) => t.name))
const hasResult = (ctx: TranscriptContext) => ctx.messages.some((m) => (m.role as string) === 'toolResult')

/** Every response from one function: parent and job chats run at once, so the order they ask in isn't fixed. */
function respond(env: ReturnType<typeof setup>, fn: (ctx: TranscriptContext) => ReturnType<typeof fauxAssistantMessage> | Promise<ReturnType<typeof fauxAssistantMessage>>) {
  faux!.setResponses(Array.from({ length: 40 }, () => fn))
  return env
}

/** Until no chat works and no report is waiting to wake one. */
async function settle(env: ReturnType<typeof setup>) {
  let quiet = 0
  // Quiet for longer than reports wait before they wake a chat.
  const enough = Math.ceil((env.services.chat.wakeDelayMs + 120) / 10)
  for (let i = 0; i < 800 && quiet < enough; i++) {
    await wait(10)
    quiet = env.services.chat.list().some((c) => env.services.chat.isRunning(c.id)) ? 0 : quiet + 1
  }
}

const traces = (env: ReturnType<typeof setup>, id: string) =>
  env.services.chat
    .messages(id)
    .flatMap((m) => m.blocks)
    .filter((b) => b.type === 'tool')
    .map((b) => (b as { trace: ToolTrace }).trace)

describe('background jobs', () => {
  it('task_whenRunInTheBackground_shouldStartAChatAndBringItsReportBack', async () => {
    const env = setup()
    respond(env, (ctx) => {
      if (isJob(ctx)) return fauxAssistantMessage('Result: done\nThe port is 4242 (config.txt:1).')
      if (lastUser(ctx).includes('job-reports')) return fauxAssistantMessage('Wrapped up: the port is 4242.')
      if (!hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('task', { description: 'Find the port', prompt: 'Read config.txt.', background: true }, { id: 't1' })], { stopReason: 'toolUse' })
      return fauxAssistantMessage('Started a job; it reports back.')
    })
    await env.services.chat.send(env.session.id, 'what port?')
    await settle(env)
    const jobs = env.services.chat.list().filter((c) => c.origin?.kind === 'job')
    expect(jobs).toHaveLength(1)
    const job = jobs[0]
    expect(job.origin).toMatchObject({ kind: 'job', parentId: env.session.id, toolCallId: 't1', access: 'reader' })
    expect(job.title).toBe('Find the port')
    // The brief in its chat says which chat started it.
    expect(env.services.chat.messages(job.id)[0]).toMatchObject({ role: 'user', jobFrom: env.session.id, blocks: [{ type: 'text', text: 'Read config.txt.' }] })
    // The call returned at once, pointing at the job's chat.
    const call = traces(env, env.session.id).find((t) => t.id === 't1')!
    expect(call.status).toBe('ok')
    expect(call.subagent).toMatchObject({ chatId: job.id, running: false })
    expect(call.result).toContain('Started in the background')
    // Its report came back as a message that woke the chat, and the agent carried on.
    const ui = env.services.chat.messages(env.session.id)
    const back = ui.find((m) => m.jobReports)
    expect(back?.jobReports).toEqual([{ chatId: job.id, title: 'Find the port', status: 'done' }])
    expect(back?.blocks).toEqual([{ type: 'text', text: '' }])
    expect(ui.at(-1)?.blocks).toContainEqual({ type: 'text', text: 'Wrapped up: the port is 4242.' })
  })

  it('task_whenTwoJobsEndTogether_shouldReportBothInOneMessage', async () => {
    const env = setup()
    respond(env, async (ctx) => {
      if (isJob(ctx)) {
        await wait(40)
        return fauxAssistantMessage(`Result: done\n${text(ctx).includes('Job A') ? 'alpha' : 'beta'}`)
      }
      if (lastUser(ctx).includes('job-reports')) return fauxAssistantMessage('Both are in.')
      if (!hasResult(ctx))
        return fauxAssistantMessage(
          [fauxToolCall('task', { description: 'Job A', prompt: 'Job A: look.', background: true }, { id: 'a' }), fauxToolCall('task', { description: 'Job B', prompt: 'Job B: look.', background: true }, { id: 'b' })],
          { stopReason: 'toolUse' }
        )
      return fauxAssistantMessage('Waiting for both.')
    })
    env.services.chat.wakeDelayMs = 300
    await env.services.chat.send(env.session.id, 'go')
    await settle(env)
    const reports = env.services.chat.messages(env.session.id).filter((m) => m.jobReports)
    expect(reports).toHaveLength(1)
    expect(reports[0].jobReports!.map((r) => r.title).sort()).toEqual(['Job A', 'Job B'])
  })

  it('abort_whenTheChatThatStartedJobsIsStopped_shouldStopThemWithoutReports', async () => {
    const env = setup()
    respond(env, async (ctx) => {
      if (isJob(ctx)) {
        await wait(400)
        return fauxAssistantMessage('Result: done\nlate')
      }
      if (!hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('task', { description: 'Slow job', prompt: 'Take your time.', background: true }, { id: 's' })], { stopReason: 'toolUse' })
      await wait(300)
      return fauxAssistantMessage('Still going.')
    })
    await env.services.chat.send(env.session.id, 'go')
    for (let i = 0; i < 100 && !env.services.chat.list().some((c) => c.origin?.kind === 'job' && env.services.chat.isRunning(c.id)); i++) await wait(10)
    const job = env.services.chat.list().find((c) => c.origin?.kind === 'job')!
    env.services.chat.abort(env.session.id)
    await settle(env)
    expect(env.services.chat.isRunning(job.id)).toBe(false)
    expect(env.services.chat.messages(env.session.id).some((m) => m.jobReports)).toBe(false)
    expect(env.services.ctx.kv.get(`jobReports:${env.session.id}`, [])).toEqual([])
  })

  it('task_whenTheJobIsAReader_shouldGiveItsChatNoWayToChangeFiles', async () => {
    const env = setup()
    let jobTools: string[] = []
    respond(env, (ctx) => {
      if (isJob(ctx)) {
        jobTools = toolNames(ctx)
        return fauxAssistantMessage('Result: done\nlooked')
      }
      if (lastUser(ctx).includes('job-reports')) return fauxAssistantMessage('ok')
      if (!hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('task', { description: 'Look', prompt: 'Look around.', background: true }, { id: 'r' })], { stopReason: 'toolUse' })
      return fauxAssistantMessage('started')
    })
    await env.services.chat.send(env.session.id, 'go')
    await settle(env)
    expect(jobTools).toContain('read')
    expect(jobTools).not.toContain('write')
    expect(jobTools.some((t) => t === 'bash' || t === 'powershell')).toBe(false)
  })

  it('jobReportMessage_whenReportsAreLong_shouldCutThemToFitOneMessage', () => {
    const long = 'x'.repeat(30_000)
    const m = jobReportMessage([
      { chatId: 'c1', title: 'One', status: 'done', text: long },
      { chatId: 'c2', title: 'Two "quoted"', status: 'failed', text: 'It failed: boom', branch: 'cloth/job/two-abc' }
    ])
    const body = (m.content as { text: string }[])[0].text
    expect(body.length).toBeLessThan(25_500)
    expect(body).toContain('whole report is in the job')
    expect(body).toContain('Background job "Two "quoted"" failed. Its changes are on branch cloth/job/two-abc')
  })
})

describe('jobs in a worktree of their own', () => {
  it('task_whenAWaitedForJobUsesAWorktree_shouldMergeItsWorkBack', async () => {
    const root = await repo()
    const env = setup({ root })
    respond(env, (ctx) => {
      const own = text(ctx).includes('You are working in your own git copy')
      if (own && !hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('write', { path: 'notes.txt', content: 'from the job\n' }, { id: 'w' })], { stopReason: 'toolUse' })
      if (own) return fauxAssistantMessage('Result: done\nnotes.txt: added')
      if (!hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('task', { description: 'Add notes', prompt: 'Add notes.txt.', access: 'writer', worktree: true }, { id: 't' })], { stopReason: 'toolUse' })
      return fauxAssistantMessage('done')
    })
    await env.services.chat.send(env.session.id, 'go')
    await settle(env)
    const call = traces(env, env.session.id).find((t) => t.id === 't')!
    expect(call.status).toBe('ok')
    // The chat itself works on a branch of its own (it can change files in a repository): the job merges into that.
    const chat = env.services.chat.get(env.session.id)
    expect(chat.worktree?.branch).toMatch(/^cloth\/chat\//)
    expect(call.result).toContain(`merged into ${chat.worktree!.branch} (1 file)`)
    expect(readFileSync(join(chat.workspace!, 'notes.txt'), 'utf8')).toBe('from the job\n')
    const branches = (await git(root, ['branch', '--format=%(refname:short)'])).stdout.trim().split('\n')
    expect(branches.sort()).toEqual([chat.worktree!.branch, 'main'].sort())
    await env.services.worktrees.finish(env.session.id, 'discard')
  }, 60_000)

  it('task_whenABackgroundJobUsesAWorktree_shouldGiveItsChatItsOwnBranch', async () => {
    const root = await repo()
    const env = setup({ root })
    respond(env, (ctx) => {
      if (isJob(ctx)) return fauxAssistantMessage('Result: done\nnothing to change')
      if (lastUser(ctx).includes('job-reports')) return fauxAssistantMessage('ok')
      if (!hasResult(ctx)) return fauxAssistantMessage([fauxToolCall('task', { description: 'Try a fix', prompt: 'Try it.', access: 'writer', worktree: true, background: true }, { id: 't' })], { stopReason: 'toolUse' })
      return fauxAssistantMessage('started')
    })
    await env.services.chat.send(env.session.id, 'go')
    await settle(env)
    const job = env.services.chat.list().find((c) => c.origin?.kind === 'job')!
    expect(job.worktree?.branch).toMatch(/^cloth\/job\/try-a-fix-/)
    // Its branch starts from the chat's own (the chat works on a branch of its own in a repository).
    expect(job.worktree?.origin).toBe(env.services.chat.get(env.session.id).workspace)
    expect(existsSync(job.workspace!)).toBe(true)
    expect(job.workspace).not.toBe(root)
    const back = env.services.chat.messages(env.session.id).find((m) => m.jobReports)
    expect(back?.jobReports?.[0]).toMatchObject({ chatId: job.id, branch: job.worktree!.branch })
    const call = traces(env, env.session.id).find((t) => t.id === 't')!
    expect(call.subagent).toMatchObject({ branch: job.worktree!.branch })
    await env.services.worktrees.finish(job.id, 'discard')
  }, 60_000)

  it('task_whenTheFolderIsNotAGitRepository_shouldRefuseAWorktree', async () => {
    const env = setup()
    respond(env, (ctx) => (hasResult(ctx) ? fauxAssistantMessage('ok') : fauxAssistantMessage([fauxToolCall('task', { description: 'Edit', prompt: 'Edit.', access: 'writer', worktree: true }, { id: 't' })], { stopReason: 'toolUse' })))
    await env.services.chat.send(env.session.id, 'go')
    await settle(env)
    const call = traces(env, env.session.id).find((t) => t.id === 't')!
    expect(call.status).toBe('error')
    expect(call.result).toMatch(/isn’t in a git repository/)
  })
})
