export const TARGETS: Record<string, { napi: string; parser: string | null }>
export const HERE: string
export function bundleEngine(dir: string): Promise<void>
export function addPackages(dir: string, target?: string): Promise<void>
