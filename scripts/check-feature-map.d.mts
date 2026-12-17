export const SKILL: string
export const MAP: Record<string, string[]>
export function featuresOf(file: string): string[]
export function staleFeatures(changed: string[]): { id: string; files: string[] }[]
