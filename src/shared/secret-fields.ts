export const SECRET_MASK = '••••••••'

const SECRET_NAME = /auth|token|key|secret|pass(word|wd)?\b|cookie|session|credential|bearer/i

export const isSecretName = (name: string): boolean => SECRET_NAME.test(name)

export function maskValue(value: string): string {
  if (!value) return value
  const scheme = /^(bearer|basic|token)\s+/i.exec(value)?.[0] ?? ''
  return `${scheme}${SECRET_MASK}`
}

export const isMasked = (value: string): boolean => value.includes(SECRET_MASK)
