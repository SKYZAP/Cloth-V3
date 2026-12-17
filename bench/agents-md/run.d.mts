export interface Bullet {
  start: number
  end: number
  text: string
}

export function bullets(text: string): Bullet[]

export function withoutBullet(text: string, n: number): string

export function arms(spec: string, agentsText: string): string[]
