export type FailureFix = 'start-lemonade' | 'check-provider' | 'other-model' | 'retry'

export interface ModelFailure {
  title: string
  detail: string
  fix: FailureFix
}

const LEMONADE = 'run-lemonade'
const UNREACHABLE = /ECONNREFUSED|connection error|connection refused|fetch failed|failed to fetch|socket hang up|other side closed|ECONNRESET|network error/i
const OFFLINE = /ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|getaddrinfo/i
const NOT_STARTED = /^Start .+ (on the Run page|in Models) first/
const REMOVED = /removed from the Run page|unknown provider|model[^\n]*(not found|does not exist|not loaded|is not available)|no such model|unknown model|model_not_found|is disabled$/i
const KEY = /\b401\b|\b403\b|unauthori[sz]ed|invalid (x-)?api[- ]?key|incorrect api key|authentication|no api key|api key is (missing|not set)|sign[- ]in (has )?expired|permission denied/i
const MONEY = /\b402\b|insufficient[_ ](quota|credit|balance|funds)|billing|credit balance|exceeded your current quota/i
const LIMIT = /\b429\b|rate[_ -]?limit|too many requests|overloaded|\b529\b/i
const TOO_LONG = /prompt (is )?too long|maximum context length|context (window|length|size)|context_length_exceeded|too many tokens|request_too_large|longer than the model/i
const MEMORY = /out of memory|insufficient memory|failed to allocate|cannot allocate|\bOOM\b|not enough (memory|vram)/i
const SERVER = /\b50[0-4]\b|internal server error|bad gateway|service unavailable|gateway timeout/i
const SLOW = /timed? ?out|ETIMEDOUT|deadline exceeded/i

const SAVED = 'Your message is saved.'

export function modelFailure(error: string, where: { providerId?: string; local?: boolean } = {}): ModelFailure {
  const lemonade = where.providerId === LEMONADE
  if (NOT_STARTED.test(error) || (UNREACHABLE.test(error) && (lemonade || where.local)))
    return lemonade
      ? { title: 'The model server isn’t running', detail: `${SAVED} Start Lemonade and Cloth will carry on.`, fix: 'start-lemonade' }
      : { title: 'The model server isn’t running', detail: `${SAVED} Start it, then try again.`, fix: 'check-provider' }
  if (TOO_LONG.test(error)) return { title: 'This chat is too long for the model', detail: 'Pick a model that can read more, or start a new chat.', fix: 'other-model' }
  if (MONEY.test(error)) return { title: 'The provider account is out of credit', detail: `${SAVED} Add credit with the provider, or use another model.`, fix: 'other-model' }
  if (LIMIT.test(error)) return { title: 'The provider is busy or you reached its limit', detail: `${SAVED} Wait a little, then try again.`, fix: 'retry' }
  if (REMOVED.test(error)) return { title: 'This model isn’t available', detail: `${SAVED} Pick another model to carry on.`, fix: 'other-model' }
  if (KEY.test(error)) return { title: 'The provider didn’t accept your sign-in', detail: `${SAVED} Check the key or sign in again.`, fix: 'check-provider' }
  if (MEMORY.test(error)) return { title: 'The model ran out of memory', detail: `${SAVED} A smaller model may fit.`, fix: 'other-model' }
  if (OFFLINE.test(error) || UNREACHABLE.test(error)) return { title: 'Cloth couldn’t reach the model', detail: `${SAVED} Check your internet connection, then try again.`, fix: 'retry' }
  if (SLOW.test(error)) return { title: 'The model took too long to answer', detail: `${SAVED} Try again, or use another model.`, fix: 'retry' }
  if (SERVER.test(error)) return { title: 'The provider had a problem', detail: `${SAVED} This is usually short. Try again.`, fix: 'retry' }
  return { title: 'The model stopped with an error', detail: `${SAVED} Try again, or use another model.`, fix: 'retry' }
}
