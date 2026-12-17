import { copyWorkingChanges, createWorkerTree, finishWorkerTree, parkWorkerTree, removeWorkerTree, WORKTREES_DIR, type MergeResult, type WorkerTree } from './worktrees'
import { checkNote, parseCheckReport } from './checks'
import type { ModelRef, SubagentRun } from '@shared/types'
import { errorMessage } from '../core/context'
import { type ToolDetails, type ToolScope } from './tools'
import { runAsCall } from './workspace'
import { Type } from 'typebox'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { accessLabel, accessOf, capAccess, maxDelegatedAccess, type AgentAccess } from '@shared/access'
import { parseOutcome } from './chat-text'
import { agentScope } from './session-config'
import { JOB_INSTRUCTIONS, SUBAGENT_INSTRUCTIONS, type AgentRunOptions, resolveDelegation, resolveModelArg, throttle, AgentRuntime } from './runtime'

/** The `task` tool: run a subagent with a fresh context and a scoped toolset. */
export function taskTool(rt: AgentRuntime, parent: Omit<AgentRunOptions, 'prompt'>): AgentTool<any, ToolDetails> {
  const tiers = parent.scope.autoTiers ? rt.tiers() : []
  const steps = !!parent.scope.sessionId && !parent.scope.depth
  const flowNow = parent.scope.workflow?.()
  // Spec → Ship and OpenSpec wait on every job's report, and a container chat's jobs share its copy: there jobs run in the turn.
  const guided = (!!flowNow && flowNow.stage !== 'done') || (!!parent.scope.openspec?.() && parent.scope.openspec()!.step !== 'done')
  const background = !!rt.jobs && steps && !parent.scope.container && !guided
  // A job that changes files can work in a git copy of its own (Spec → Ship's build and review stages always do).
  const isolation = maxDelegatedAccess(rt.subagentSettings()) !== 'reader' && !!parent.scope.workspace && !parent.scope.container && flowNow?.stage !== 'build' && flowNow?.stage !== 'review'
  return {
    name: 'task',
    label: 'Subagent',
    description:
      maxDelegatedAccess(rt.subagentSettings()) !== 'reader'
        ? 'Run a subagent on a self-contained job with its own fresh context and return its report. access sets what a plain job may do: "reader" (default) reads and searches but changes nothing; "writer" can also edit files in the workspace; "operator" can also run commands. kind says what the job is: "build" (default) for anything that makes or fixes something, including a fix that a check found; "check" only for a job that tests or reviews finished work by running it and changes no project files (it reports only findings it proved with a command and its output; in Spec → Ship it works in a throwaway copy of the project). The chat’s own access caps all of these. The subagent cannot see this conversation, so put everything it needs in prompt.'
        : 'Run a read-only subagent (a reader) on a self-contained job with its own fresh context and return its report. It can read and search but not change anything. The subagent cannot see this conversation, so put everything it needs in prompt.',
    parameters: Type.Object({
      description: Type.String({ description: 'Short label for the job (3–6 words), shown to the user' }),
      prompt: Type.String({ description: 'Complete instructions: goal, relevant context, and what to report back' }),
      access: Type.Optional(Type.Union([Type.Literal('reader'), Type.Literal('writer'), Type.Literal('operator')], { description: 'What the job may do (default reader)' })),
      kind: Type.Optional(Type.Union([Type.Literal('build'), Type.Literal('check')], { description: 'build (default): makes or fixes something. check: only tests or reviews finished work and changes no project files' })),
      ...(rt.delegates(parent.scope.agentId).length ? { agent: Type.Optional(Type.String({ description: `A saved agent to run instead of a plain job: ${rt.delegates(parent.scope.agentId).map((a) => a.name).join(', ')}` })) } : {}),
      ...(tiers.length
        ? {
            tier: Type.Optional(
              Type.Union(
                tiers.map((t) => Type.Literal(t.id)),
                { description: `The reasoning level (model and effort) the job runs with. Pick the cheapest that gets it right the first time; when unsure between two, pick the higher. ${tiers.map((t) => `${t.id} (${t.name}): ${t.purpose || 'no purpose given'}`).join(' ')}` }
              )
            )
          }
        : {}),
      model: Type.Optional(Type.String({ description: `Optional: the model the job runs on, as provider/model${rt.starredHint()}. Only when the user asked for one or the job clearly needs a different model; otherwise leave it out.` })),
      ...(steps ? { step: Type.Optional(Type.Integer({ description: 'Which step of your todo list this work is for.' })) } : {}),
      ...(parent.scope.workflow?.()?.stage === 'build'
        ? { continueFrom: Type.Optional(Type.String({ description: 'Spec → Ship Build only: a branch an earlier worker left unfinished work on (named in its error). The new worker starts from that work instead of from scratch.' })) }
        : {}),
      ...(background
        ? {
            background: Type.Optional(
              Type.Boolean({
                description:
                  'true: the job runs in the background as a chat of its own (the user can open it and reply) while you carry on. Its report arrives here as a message when it ends, so don’t wait for it or check on it: do other work, and end your turn when nothing else is left. Use it for long jobs, or several at once whose results you don’t need before your next step. Default false: you wait for the report.'
              })
            )
          }
        : {}),
      ...(isolation
        ? {
            worktree: Type.Optional(
              Type.Boolean({
                description:
                  'true: a job that changes files works in a git copy of its own on a new branch, so jobs running at the same time don’t edit the same checkout. It starts from the last commit: uncommitted changes aren’t in it. A job you wait for is merged back when it ends (kept on its branch if that conflicts); a background job stays on its branch for the user to merge from its chat. Needs a folder in a git repository.'
              })
            )
          }
        : {})
    }),
    execute: async (id, params, signal, onUpdate) => {
      // `role` is what older turns sent (scout, worker, verifier); it maps onto access and kind.
      const p = params as { description: string; prompt: string; access?: AgentAccess; kind?: 'build' | 'check'; role?: SubagentRun['role']; agent?: string; tier?: string; model?: string; step?: number; continueFrom?: string; background?: boolean; worktree?: boolean }
      const cfg = rt.subagentSettings()
      const named = p.agent ? rt.ws.agents?.byName(p.agent) : null
      if (p.agent && !named) throw new Error(`There is no agent called "${p.agent}". Run a plain job with an access level instead.`)
      // What was asked (a saved agent's own level, else the job's), capped by Settings → Subagents and by what the chat itself may do.
      const asked: AgentAccess = named ? accessOf(named) : (p.access ?? (p.role === 'worker' ? 'operator' : 'reader'))
      const chatAccess: AgentAccess = parent.scope.fileAccess !== 'write' ? 'reader' : parent.scope.shell ? 'operator' : 'writer'
      const limit = capAccess(maxDelegatedAccess(cfg), chatAccess)
      const access = capAccess(asked, limit)
      const why = limit === chatAccess && chatAccess !== maxDelegatedAccess(cfg) ? (chatAccess === 'reader' ? 'this chat can only read right now' : 'this chat can’t run commands') : 'Settings → Subagents limits what delegated jobs may do'
      // Asking for more than may be given is refused with the reason, so the agent can plan around it instead of being quietly capped.
      if (!named && p.access && access !== p.access) {
        throw new Error(`A job from this chat can be at most a ${accessLabel(limit)} (${why}), so access "${p.access}" isn’t allowed. Ask for "${limit}"${limit === 'reader' ? '' : ' or less'}, or tell the user what you’d need.`)
      }
      const capped = named && access !== asked ? `Ran as a ${accessLabel(access)} rather than the agent’s own ${accessLabel(asked)}: ${why}.` : ''
      if (p.background && !background) throw new Error('Background jobs aren’t available here: run it without background, and wait for its report.')
      if (p.worktree && !isolation) throw new Error('A worktree of its own isn’t available here: run it without worktree.')
      // A check runs things, so it needs a chat that may run commands; without that it is a reader.
      const verify = !named && (p.kind === 'check' || p.role === 'verifier') && !!parent.scope.shell && !!parent.scope.workspace
      const role: SubagentRun['role'] = verify ? 'verifier' : access === 'reader' ? 'scout' : 'worker'
      const nextDepth = (parent.scope.depth ?? 0) + 1
      // Bounded recursive delegation: depth-1 worker leads may delegate leaf scout/verifier sub-tasks (depth 2), never deeper.
      const canRecurse = nextDepth < 2 && !!parent.scope.subagents && role === 'worker'
      let scope: ToolScope = {
        ...parent.scope,
        depth: nextDepth,
        subagents: canRecurse,
        ...(role === 'scout' ? { fileAccess: 'read' as const, shell: false } : role === 'verifier' ? { fileAccess: 'read' as const, shell: true } : { fileAccess: 'write' as const, shell: access === 'operator' && !!parent.scope.shell })
      }
      if (named) {
        scope = { ...agentScope(named, scope), depth: nextDepth, subagents: canRecurse }
        if (named.mcpServers && rt.ws.mcp) {
          scope.mcpServers = rt.ws.mcp.chatServers(named.mcpServers)
          await rt.ws.mcp.ensure(scope.mcpServers)
        }
      }
      // Spec → Ship reviewers read the change and the spec: no browser, web, knowledge, MCP or custom tools to wander into.
      if (parent.scope.workflow?.()?.stage === 'review' && role === 'scout') {
        scope = { ...scope, mcpServers: [], webEnabled: false, knowledgeEnabled: false, customTools: false, computerUse: false, images: false }
      }
      const usable = (m: ModelRef | null | undefined): m is ModelRef => !!m && rt.providers.list().some((pr) => pr.id === m.providerId && pr.enabled)
      // The tier asked for, the agent's own model and effort, its tier, then Settings → Subagents and the chat.
      // A plain job (no saved agent) goes straight from the tier to Settings → Subagents and the chat.
      const delegation = resolveDelegation({
        tierArg: p.tier,
        autoTiers: !!parent.scope.autoTiers,
        tiers: rt.tiers(),
        agent: named ?? null,
        chat: { model: parent.model, thinking: parent.thinking },
        fallback: { model: usable(cfg.model) ? cfg.model : parent.model, thinking: cfg.thinking === 'inherit' ? parent.thinking : cfg.thinking },
        usable
      })
      const { thinking, tier } = delegation
      // A model the call names wins; otherwise checks run on the review model when one is set (a second family catches what the builder's own misses).
      const pinned = resolveModelArg(p.model, rt.providers.list())
      const note = [delegation.note, pinned.note].filter(Boolean).join(' ') || undefined
      const model = pinned.model ?? (role === 'verifier' && usable(cfg.reviewModel) ? cfg.reviewModel : delegation.model)
      const todos = steps && typeof p.step === 'number' && Number.isInteger(p.step) ? (parent.scope.todos?.() ?? []) : []
      const step = p.step !== undefined && p.step >= 1 && p.step <= todos.length ? { step: p.step, stepText: todos[p.step - 1].content } : {}
      const base = {
        role,
        access: role === 'verifier' ? ('operator' as const) : access,
        ...(named ? { agent: named.name } : {}),
        description: p.description || named?.name || 'Subagent',
        model: model.modelId,
        ...(tier ? { tier: tier.id, tierName: tier.name } : {}),
        ...step
      }
      // In the background: a chat of its own runs the job and reports back here when it ends; this call returns now.
      if (p.background && rt.jobs && parent.scope.sessionId) {
        const most = Math.max(1, cfg.maxParallel)
        const busy = rt.jobs.running(parent.scope.sessionId)
        if (busy >= most) throw new Error(`${busy} background job${busy === 1 ? ' is' : 's are'} still running from this chat (at most ${most} at once). Wait for one to report, or run this job without background.`)
        const started = await rt.jobs.start({
          parentId: parent.scope.sessionId,
          toolCallId: id,
          job: base.description,
          prompt: p.prompt,
          systemPrompt: [JOB_INSTRUCTIONS(role), tier?.instructions?.trim() ? `Rules for this job (${tier.name} tier):\n${tier.instructions.trim()}` : '', named ? '' : cfg.instructions.trim()].filter(Boolean).join('\n\n'),
          model,
          thinking,
          access: role === 'verifier' ? 'operator' : access,
          agentId: named?.id ?? null,
          worktree: !!p.worktree && role !== 'scout'
        })
        const where = started.branch ? ` It works on branch ${started.branch} in a worktree of its own; the user merges it (or opens a pull request) from its chat.` : ''
        const notes = [note, capped].filter(Boolean).join(' ')
        return {
          content: [{ type: 'text', text: `Started in the background as its own chat ("${started.title}").${where} Its report arrives here as a message when it ends: don’t wait for it or check on it. Carry on with other work, and end your turn when nothing else is left.${notes ? ` (${notes})` : ''}` }],
          details: { subagent: { ...base, blocks: [], running: false, chatId: started.chatId, ...(started.branch ? { branch: started.branch } : {}) } } as unknown as ToolDetails
        }
      }
      // Show the job as an agent run straight away: until its first update it would be a plain tool card.
      onUpdate?.({ content: [{ type: 'text', text: 'Starting…' }], details: { subagent: { ...base, blocks: [], running: true } } as unknown as ToolDetails })
      const release = await rt.subagentSlot(signal, () =>
        onUpdate?.({ content: [{ type: 'text', text: 'Queued…' }], details: { subagent: { ...base, blocks: [], running: true, queued: true } } as unknown as ToolDetails })
      )
      const started = Date.now()
      const job = p.description || named?.name || 'Subagent'
      if (named) rt.ws.agents?.jobStarted(named.id, job)
      let files: string[] = []
      // Spec → Ship builds tickets in parallel: a worker gets its own git checkout, merged back when it ends (in Review
      // too, where workers fix what the checks proved). A verifier gets a throwaway checkout with the change as it
      // stands, uncommitted files included, and may change anything there for its probes.
      const flow = parent.scope.workflow?.()
      let tree: WorkerTree | null = null
      let treeNote = ''
      const inFlow = flow?.stage === 'build' || flow?.stage === 'review'
      // Asked for in any chat: its own checkout, merged back when it ends, as in Spec → Ship.
      const ownTree = !inFlow && !!p.worktree && role !== 'scout'
      if ((inFlow || ownTree) && (role === 'worker' || role === 'verifier') && scope.workspace && !scope.container) {
        const label = role === 'verifier' ? `check ${p.description || ''}`.trim() : p.description || 'ticket'
        try {
          tree = await createWorkerTree(scope.workspace, WORKTREES_DIR, { slug: inFlow ? flow!.slug : 'job', label, id, from: inFlow && role === 'worker' ? p.continueFrom?.trim() || undefined : undefined, commitDocs: inFlow })
        } catch (err) {
          if (ownTree) {
            release()
            if (named) rt.ws.agents?.jobEnded(named.id, job, false)
            throw new Error(`Couldn't make a git copy for the job: ${errorMessage(err)}. Run it without worktree.`)
          }
          treeNote = `Couldn't make a separate git copy (${errorMessage(err)}), so it worked in the chat's folder${role === 'verifier' ? ', changing nothing' : ''}.`
        }
        if (!tree && ownTree) {
          release()
          if (named) rt.ws.agents?.jobEnded(named.id, job, false)
          throw new Error('The chat’s folder isn’t in a git repository on a branch, so the job can’t have a worktree. Run it without worktree.')
        }
        if (tree?.missingFrom) treeNote = `There is no branch ${tree.missingFrom} to carry on from (an earlier worker that changed nothing leaves none), so it started from ${tree.base} in its own copy.`
        if (tree && role === 'verifier') await copyWorkingChanges(tree).catch((err) => (treeNote = `Its copy may miss uncommitted changes (${errorMessage(err)}).`))
        if (tree) {
          scope = { ...scope, workspace: tree.workspace, ...(role === 'verifier' ? { fileAccess: 'write' as const } : {}) }
          // Going on by itself, work in its own copy doesn't stop for approvals (risky actions still ask in Manual).
          if (inFlow && flow!.autoContinue !== false) scope = { ...scope, autoApprove: () => 'all' }
        }
      }
      // Live progress for the chat, at most four updates a second.
      const progress = throttle((run: SubagentRun) => onUpdate?.({ content: [{ type: 'text', text: 'Working…' }], details: { subagent: run } as unknown as ToolDetails }), 250)
      const { result, changes } = await runAsCall(id, 'task', signal, () =>
        rt.run({
          model,
          prompt: p.prompt,
          systemPrompt: [
            SUBAGENT_INSTRUCTIONS(role),
            tier?.instructions?.trim() ? `Rules for this job (${tier.name} tier):\n${tier.instructions.trim()}` : '',
            tree && role === 'verifier'
              ? `You are working in your own throwaway copy of the project (with the change as it stands, uncommitted files included). Change whatever your probes need: the copy is deleted when you finish and nothing in it is kept.`
              : tree
              ? [
                  `You are working in your own git copy of the project, on branch ${tree.branch}. Don't commit, merge or switch branches: when you finish, Cloth commits your changes and merges them into ${tree.base} itself, and tells the agent that sent you whether that worked.`,
                  tree.from
                    ? `It carries on from earlier unfinished work (${tree.from}), with the latest ${tree.base} already merged in${tree.conflicts?.length ? `. These files have merge conflicts (<<<<<<< / ======= / >>>>>>> markers): resolve them first, keeping both sides' intent: ${tree.conflicts.join(', ')}` : ', cleanly'}.`
                    : ''
                ]
                  .filter(Boolean)
                  .join(' ')
              : '',
            named ? `You are the "${named.name}" agent. ${named.purpose}` : '',
            named ? named.instructions.trim() : cfg.instructions.trim()
          ]
            .filter(Boolean)
            .join('\n\n'),
          scope,
          thinking,
          signal,
          // A ticket is a whole vertical slice: Build workers get more room than a quick job, and so do checks that drive the app.
          maxTurns: Math.max(1, cfg.maxTurns, tree ? 80 : 0, role === 'verifier' ? 40 : 0),
          onEvent: (turn, now) => {
            files = now.files
            progress({ ...base, blocks: turn.blocks, running: true, ...(turn.usage ? { usage: turn.usage } : {}), ...(now.current ? { current: now.current } : {}), ...(files.length ? { files } : {}) })
          }
        })
      )
        .catch(async (err) => {
          rt.providers.usage.tool('task', 'builtin', Date.now() - started, false)
          if (named) rt.providers.usage.agentRun(named.id, role, Date.now() - started, false)
          if (named) rt.ws.agents?.jobEnded(named.id, job, false)
          if (tree && role === 'verifier') await removeWorkerTree(tree, true).catch(() => undefined)
          else if (tree) {
            const kept = await parkWorkerTree(tree, p.description || 'ticket').catch(() => null)
            if (kept) throw new Error(`${errorMessage(err)}. Its unfinished work is kept on branch ${kept}: start the next worker with continueFrom "${kept}" to carry on from it.`)
          }
          throw err
        })
        .finally(() => {
          if (parent.scope.sessionId) rt.blackboard.releaseOwner(parent.scope.sessionId, named?.id || `subagent-d${nextDepth}`)
          progress.cancel()
          release()
        })
      rt.providers.usage.tool('task', 'builtin', Date.now() - started, true)
      if (named) rt.providers.usage.agentRun(named.id, role, Date.now() - started, true)
      if (named) rt.ws.agents?.jobEnded(named.id, job, true)
      for (const c of changes) if (!files.includes(c.path)) files = [...files, c.path]
      // Its own checkout: commit and merge back. Its changes are commits now, so they aren't offered for undo.
      let merged = ''
      if (tree && role === 'verifier') {
        // A check's copy is thrown away: its probes and scratch files never reach the chat's folder.
        await removeWorkerTree(tree, true).catch((err) => console.warn('[cloth] removing a check copy failed:', errorMessage(err)))
        files = []
      } else if (tree) {
        const t = tree
        let m = await finishWorkerTree(t, p.description || 'Ticket').catch((err): MergeResult => ({ merged: false, files: [], error: `Couldn't merge its work: ${errorMessage(err)}. It is kept on branch ${t.branch}.` }))
        if (!m.merged && m.conflicts?.length) {
          if (parent.scope.sessionId) {
            rt.blackboard.write(
              parent.scope.sessionId,
              `merge-conflict:${t.branch}`,
              `Branch ${t.branch} conflicted with ${t.base} in: ${m.conflicts.join(', ')}.`,
              'coordinator',
              ['merge-conflict']
            )
          }
          // Auto-invoke a scoped merge-conflict resolver worker once when enabled (default on).
          if (cfg.autoResolveConflicts !== false && !signal?.aborted && parent.scope.workspace) {
            const resolverTree = await createWorkerTree(parent.scope.workspace, WORKTREES_DIR, { slug: 'merge-fix', label: `resolve ${t.branch}`, id: `${id}_fix`, from: t.branch }).catch(() => null)
            if (resolverTree) {
              try {
                await rt.run({
                  model,
                  prompt: `Resolve the git merge conflicts between branch ${t.branch} and ${t.base} in these files: ${m.conflicts.join(', ')}. Preserve the intent of both sides, remove all conflict markers (<<<<<<<, =======, >>>>>>>), and verify there are no syntax/type errors. Do not run git merge or git commit yourself.`,
                  systemPrompt: 'You are Cloth’s automated Merge-Conflict Resolver. Edit only the conflicting files cleanly and keep both sides’ intended behavior intact.',
                  scope: { ...scope, workspace: resolverTree.workspace, depth: 2, subagents: false, fileAccess: 'write' },
                  thinking,
                  signal,
                  maxTurns: 20
                })
                const resolved = await finishWorkerTree(resolverTree, `Resolve merge conflict from ${t.branch}`).catch((): MergeResult => ({ merged: false, files: [] }))
                if (resolved.merged) {
                  m = resolved
                  if (parent.scope.sessionId) {
                    rt.blackboard.write(
                      parent.scope.sessionId,
                      `merge-conflict:${t.branch}`,
                      `Auto-resolved merge conflicts in ${resolved.files.join(', ') || 'conflicting files'} and merged ${t.branch} into ${t.base}.`,
                      'merge-resolver',
                      ['merge-conflict', 'resolved']
                    )
                  }
                }
              } catch {
                await removeWorkerTree(resolverTree, false).catch(() => undefined)
              }
            }
          }
        }
        merged = m.merged ? (m.files.length ? `Worked in its own git copy; merged into ${t.base} (${m.files.length} file${m.files.length === 1 ? '' : 's'}).` : 'Worked in its own git copy; it changed nothing.') : (m.error ?? 'Not merged.')
        files = m.files
      }
      const report = result.text || '(the subagent finished without a report)'
      const outcome = role === 'verifier' ? undefined : parseOutcome(result.text)
      // A check counts only with its verdict and proof: a report without them is a gap, never a pass.
      const check = role === 'verifier' ? parseCheckReport(result.text) : null
      const notes = [note, capped, treeNote, merged, check ? checkNote(check) : ''].filter(Boolean)
      const keep = tree ? [] : changes
      const verdict = check ? { verdict: check.verdict, proven: check.findings.length } : {}
      return {
        content: [{ type: 'text', text: notes.length ? `${report}\n\n(${notes.join(' ')})` : report }],
        details: { subagent: { ...base, blocks: result.turn.blocks, running: false, usage: result.turn.usage, ...(files.length ? { files } : {}), ...(outcome ? { outcome } : {}), ...verdict }, ...(keep.length ? { changes: keep } : {}) } as unknown as ToolDetails
      }
    }
  }
}
