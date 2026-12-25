import { isMobile } from '@/lib/platform'

export const HERE = isMobile ? 'your computer' : 'this device'
export const ON_HERE = isMobile ? 'On your computer' : 'On this device'
export const Here = isMobile ? 'Your computer' : 'This device'
export const HERE_TITLE = isMobile ? 'Your Computer' : 'This Device'

export const gb = (n: number) => `${n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')} GB`
export const aboutWords = (tokens: number) => (Math.round((tokens * 0.75) / 1000) * 1000).toLocaleString()

export function secondsText(ms: number): string {
  const s = ms / 1000
  if (s < 1) return 'under 1 s'
  if (s < 60) return `${Math.round(s)} s`
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}
