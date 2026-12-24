import type { TextSize } from './types'

export const TEXT_SIZES: TextSize[] = ['small', 'normal', 'large', 'largest']

export const ZOOM: Record<TextSize, number> = { small: 0.9, normal: 1, large: 1.15, largest: 1.3 }

export const zoomFor = (size: TextSize): number => ZOOM[size] ?? 1

export function stepTextSize(size: TextSize, by: 1 | -1): TextSize {
  const at = TEXT_SIZES.indexOf(size)
  return TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, (at < 0 ? 1 : at) + by))]
}

export function textSizeKey(e: { key: string; mod: boolean; alt: boolean }): 1 | -1 | 0 | null {
  if (!e.mod || e.alt) return null
  if (e.key === '+' || e.key === '=') return 1
  if (e.key === '-' || e.key === '_') return -1
  return e.key === '0' ? 0 : null
}
