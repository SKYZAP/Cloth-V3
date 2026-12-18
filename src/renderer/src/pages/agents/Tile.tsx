import clsx from 'clsx'
import { motion } from 'motion/react'
import { AgentFace, type FaceMood } from '@/components/AgentFace'
import type { AgentLook } from '@shared/agent-look'

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || '?'

const SIZE = { sm: 36, lg: 40, xl: 56 }

export function Tile({ agent, look, size = 'sm', mood, layoutId, className }: { agent?: { id: string; look?: unknown }; look?: AgentLook; size?: keyof typeof SIZE; mood?: FaceMood; layoutId?: string; className?: string }) {
  return (
    <motion.span layoutId={layoutId} aria-hidden="true" className={clsx('relative flex shrink-0', className)}>
      <AgentFace agent={agent} look={look} size={SIZE[size]} mood={mood} />
    </motion.span>
  )
}
