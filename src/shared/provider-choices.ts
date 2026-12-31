import type { DetectedProvider, ProviderKind, ProviderPreset } from './types'

export interface ProviderChoice {
  id: string
  label: string
  kind: ProviderKind
  baseUrl: string
  needsKey: boolean
  signIn: string | null
  signInOnly: boolean
  found: boolean
}

const SIGN_IN_ONLY = ['openai-codex', 'github-copilot']

export function providerChoices(presets: ProviderPreset[], detected: DetectedProvider[]): ProviderChoice[] {
  const fresh = new Map(detected.filter((d) => !d.alreadyConnected).map((d) => [d.id, d]))
  const known = presets.map((p): ProviderChoice => {
    const found = fresh.get(p.id)
    fresh.delete(p.id)
    return {
      id: p.id,
      label: p.label,
      kind: p.kind,
      baseUrl: found?.baseUrl ?? p.baseUrl,
      needsKey: p.needsKey,
      signIn: (p.oauth && p.builtinProviderId) || null,
      signInOnly: SIGN_IN_ONLY.includes(p.id) && !found,
      found: !!found
    }
  })
  const others = [...fresh.values()].map((d): ProviderChoice => ({ id: d.id, label: d.name, kind: d.kind, baseUrl: d.baseUrl, needsKey: false, signIn: null, signInOnly: false, found: true }))
  return [...known, ...others]
}

export const keyRefused = (message: string): boolean => /^HTTP 40[13]\b/.test(message)

export function testProblem(message: string): string {
  if (keyRefused(message)) return 'The API key was not accepted.'
  if (/^HTTP 404\b/.test(message)) return 'This address has no list of models. Check the address.'
  if (/^HTTP 429\b/.test(message)) return 'The provider says there have been too many requests. Try again in a minute.'
  if (/timeout|timed out/i.test(message)) return 'The provider took too long to answer.'
  if (/^(fetch failed|connect |getaddrinfo )|ECONNREFUSED|ENOTFOUND/i.test(message)) return 'Nothing answered at this address. Check it, and that the server is running.'
  return message
}
