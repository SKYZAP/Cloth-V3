import { TOOL_PACKS, packOn } from '@shared/tool-packs'
import { useApp } from '@/lib/store'
import { Button } from '@/components/ui'

export function OffPacks() {
  const packs = useApp((s) => s.settings?.toolPacks)
  const updateSettings = useApp((s) => s.updateSettings)
  const off = TOOL_PACKS.filter((p) => packs && !packOn({ toolPacks: packs }, p.id))
  if (!off.length) return null
  const turnOn = () => updateSettings({ toolPacks: Object.fromEntries(Object.entries(packs ?? {}).filter(([, on]) => on)) })
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-elev px-3 py-2.5 text-ui">
      <span className="min-w-0 flex-1">You turned off these Cloth tools: {off.map((p) => p.title).join(', ')}</span>
      <Button size="sm" onClick={() => void turnOn()}>
        Turn on
      </Button>
    </div>
  )
}
