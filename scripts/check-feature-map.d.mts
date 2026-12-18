export const SKILL: string
export const MAP: Record<string, string[]>
export function featuresOf(file: string): string[]
export const NOT_ON_PULL_REQUESTS: string[]

export function touchedFeatures(changed: string[]): string[]

export function staleFeatures(changed: string[]): { id: string; files: string[] }[]
