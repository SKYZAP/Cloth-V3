import type { ToolPackId } from '@shared/tool-packs'
import type { AgentTier } from '@shared/types'
import type { ToolScope } from './tools'

export interface GuideFacts {
  collections: number
  agents: { name: string; purpose: string }[]
  tiers: AgentTier[]
  images: boolean
}

export const KNOWLEDGE_GUIDE =
  'Use `rag_search` whenever the question may be answered by the local knowledge base. Search iteratively: refine queries if results are weak. Ground claims in results and cite them inline as [n] using the numbers from the most recent search. If the knowledge base has nothing relevant, say so.'

const WEB_GUIDE =
  'You can search the public web with `web_search` and read pages with `web_fetch`. Prefer the local knowledge base for project-specific questions; use the web for current or external information, and cite web results as [n].'

const IMAGES_GUIDE = 'You can create images with `generate_image` when the user asks for a picture, illustration, logo, mockup or similar. The image appears inline for the user.'

const TODO_GUIDE =
  'For tasks with three or more steps, keep a todo list with `todo_write`: write the plan first, then update it when a step finishes (several items at once is fine) rather than before and after each step. Skip it for simple questions and short changes.'

const SUBAGENTS_GUIDE =
  'Use `task` to hand a self-contained job to a subagent with its own fresh context — e.g. exploring a large codebase, researching a question across many files or pages, or independent investigations you can run in parallel (call `task` several times in one turn). Don’t send an agent to explore code you will then need to read yourself to make the change: for a change touching a handful of files, read them yourself, since a scout’s report doesn’t save you that reading. access "reader" only reads and searches; "writer" can also edit files; "operator" can also run commands. kind "check" makes it a check that runs finished work (tests, probe scripts, the real app), changes no project files and reports only findings it proved with a command and its output; anything that makes or fixes something is kind "build" (the default). Give the subagent everything it needs in the prompt: it cannot see this conversation. It returns a concise report; relay what matters. Do simple lookups yourself.'

function subagentLines(scope: ToolScope, facts: GuideFacts): string[] {
  if (!scope.subagents || scope.depth) return []
  return [
    '## Subagents',
    SUBAGENTS_GUIDE,
    ...(facts.agents.length ? ['These saved agents can take a job (pass its name as `agent`) when the job matches their purpose:', ...facts.agents.map((a) => `- ${a.name}: ${a.purpose || 'no purpose given'}`)] : []),
    ...(scope.autoTiers && facts.tiers.length
      ? [
          'For multi-step work, plan with `todo_write` first and delegate the steps to agents with `task` (pass `step`). Give each job the cheapest `tier` that gets that step right the first time; when unsure between two tiers, pick the higher.',
          "Write each brief so it stands alone: the agent can't see this chat. Name the files, the constraints, what done looks like and how to check it.",
          "Treat each report as a claim: check the changed files (and rerun the check when it's cheap) before telling the user it's done. If something is wrong, send the job back with the specific defects, at most twice, then rethink the plan or ask the user.",
          'Keep visual and UX design decisions yourself; put the decided design into the brief.'
        ]
      : [])
  ]
}

const SHORT = 110

export function agentsToLoad(scope: ToolScope, facts: GuideFacts): string[] {
  if (!scope.subagents || scope.depth || !facts.agents.length) return []
  const short = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT).trimEnd()}…` : text)
  return ['', 'Saved agents can take a whole job that matches their purpose. Load `plans`, then use `task`:', ...facts.agents.map((a) => `- ${a.name}: ${short(a.purpose) || 'no purpose given'}`)]
}

export function packGuide(id: ToolPackId, scope: ToolScope, facts: GuideFacts): string[] {
  switch (id) {
    case 'knowledge':
      return facts.collections ? ['## Knowledge base', KNOWLEDGE_GUIDE] : []
    case 'web':
      return scope.webEnabled ? ['## Web', WEB_GUIDE] : []
    case 'pages':
      return facts.images ? ['## Images', IMAGES_GUIDE] : []
    case 'plans':
      return [...(scope.sessionId && !scope.depth ? ['## Todo list', TODO_GUIDE] : []), ...subagentLines(scope, facts)]
    default:
      return []
  }
}
