import { Star, X } from '@phosphor-icons/react'
import { useApp } from '@/lib/store'
import { IconButton } from '@/components/ui'
import { TagChips } from './ModelRow'
import { toggleStar } from './rows'
import type { Tag } from './tags'

export function PanelHead({ name, tags, starKey, onClose }: { name: string; tags: Tag[]; starKey?: string; onClose(): void }) {
  const starred = useApp((s) => !!starKey && !!s.settings?.starredModels.includes(starKey))
  return (
    <div className="flex shrink-0 items-start gap-1 pb-3 pl-5 pr-[max(12px,var(--window-controls))] pt-2.5">
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-2.5">
        <h2 className="truncate text-[17px] font-semibold leading-snug text-fg" translate="no" title={name}>
          {name}
        </h2>
        <TagChips tags={tags} />
      </div>
      {starKey && (
        <IconButton aria-label={`Favourite ${name}`} aria-pressed={starred} title={starred ? 'Remove from favourites' : 'Add to favourites'} onClick={() => toggleStar(starKey)}>
          <Star size={15} weight={starred ? 'fill' : 'regular'} className={starred ? 'text-warn' : undefined} />
        </IconButton>
      )}
      <IconButton aria-label="Close" title="Close (Esc)" onClick={onClose}>
        <X size={15} />
      </IconButton>
    </div>
  )
}
