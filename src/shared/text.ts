export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITIES[c])
