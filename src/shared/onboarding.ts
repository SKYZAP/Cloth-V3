export type OnboardingStep = 'welcome' | 'model' | 'folder' | 'langs' | 'deps' | 'import' | 'modes'

export type SetupExtra = 'folder' | 'langs' | 'deps' | 'import'

export const ONBOARDING_STEPS = ['welcome', 'model', 'modes'] as const satisfies OnboardingStep[]
export const SETUP_EXTRAS: SetupExtra[] = ['folder', 'langs', 'deps', 'import']

export interface OnboardingState {
  completedAt: number | null
  skipped: OnboardingStep[]
  step: OnboardingStep
  cardDismissed?: boolean
  where?: 'local' | 'account'
  asked?: SetupExtra[]
  bestPractices?: { collectionId: string; workflowId: string } | null
}

export const isExtra = (step: OnboardingStep): step is SetupExtra => SETUP_EXTRAS.some((x) => x === step)

export function setupStep(asked: OnboardingStep | null, state: OnboardingState | null): 'welcome' | 'model' | SetupExtra {
  if (asked && isExtra(asked)) return asked
  if (asked === 'welcome') return 'welcome'
  const reached = asked === 'model' || (!!state && state.step !== 'welcome')
  return reached && state?.where ? 'model' : 'welcome'
}

export const mayAsk = (state: OnboardingState | null, what: SetupExtra) => !!state?.completedAt && !!state.where && !state.asked?.includes(what)

export type LanguageId = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | 'cpp' | 'java' | 'csharp' | 'php' | 'ruby'

export interface LanguageInfo {
  id: LanguageId
  name: string
  frameworks: string[]
}

export const LANGUAGES: LanguageInfo[] = [
  { id: 'typescript', name: 'TypeScript', frameworks: ['React', 'Next.js', 'Node.js', 'Electron', 'Vue', 'Svelte', 'Angular'] },
  { id: 'javascript', name: 'JavaScript', frameworks: ['React', 'Node.js', 'Express', 'Vue'] },
  { id: 'python', name: 'Python', frameworks: ['FastAPI', 'Django', 'Flask', 'pandas', 'PyTorch'] },
  { id: 'go', name: 'Go', frameworks: ['Gin', 'Echo'] },
  { id: 'rust', name: 'Rust', frameworks: ['Tokio', 'Axum', 'Tauri'] },
  { id: 'cpp', name: 'C / C++', frameworks: ['CMake', 'Qt'] },
  { id: 'java', name: 'Java', frameworks: ['Spring Boot'] },
  { id: 'csharp', name: 'C#', frameworks: ['.NET', 'ASP.NET Core', 'Unity'] },
  { id: 'php', name: 'PHP', frameworks: ['Laravel', 'Symfony'] },
  { id: 'ruby', name: 'Ruby', frameworks: ['Rails'] }
]

export interface FolderScan {
  path: string
  git: { branch: string | null } | null
  instructions: string | null
  languages: { id: LanguageId; files: number; share: number }[]
  frameworks: string[]
  subprojects: string[]
  partial: boolean
}

export interface LanguageServerInfo {
  id: LanguageId
  status: 'bundled' | 'installed' | 'found' | 'missing' | 'none'
  program: string | null
  url?: string
  installable?: boolean
  version?: string
  needs?: { name: string; url: string } | null
}

export type ImportSourceId = 'claude-code' | 'claude-desktop' | 'cursor' | 'codex' | 'copilot' | 'agents' | 'omp'

export interface ImportSource {
  id: ImportSourceId
  name: string
  path: string
  skills: { name: string; description: string; dir: string; imported: boolean }[]
  agents: { name: string; description: string; file: string; imported: boolean }[]
  mcp: { name: string; summary: string; imported: boolean }[]
}

export interface ImportSelection {
  skills: string[]
  agents: string[]
  mcp: { source: ImportSourceId; name: string }[]
}

export interface ImportResult {
  skills: string[]
  agents: string[]
  mcp: string[]
  errors: string[]
}

export type BestPracticeCadence = 'weekly' | 'monthly' | 'once'
