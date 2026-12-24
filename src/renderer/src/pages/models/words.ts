import { isMobile } from '@/lib/platform'

const mac = !isMobile && window.cloth.platform === 'darwin'

export const HERE = mac ? 'this Mac' : isMobile ? 'your computer' : 'this computer'
export const ON_HERE = isMobile ? 'On your computer' : mac ? 'On this Mac' : 'On this computer'
export const Here = mac ? 'This Mac' : isMobile ? 'Your computer' : 'This computer'

export const gb = (n: number) => `${n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')} GB`
export const aboutWords = (tokens: number) => (Math.round((tokens * 0.75) / 1000) * 1000).toLocaleString()

export function secondsText(ms: number): string {
  const s = ms / 1000
  if (s < 1) return 'under 1 s'
  if (s < 60) return `${Math.round(s)} s`
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}
