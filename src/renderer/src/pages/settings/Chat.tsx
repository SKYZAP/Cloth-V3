import { useState } from 'react'
import { X } from '@phosphor-icons/react'
import type { Settings } from '@shared/types'
import { activeTheme, allThemes, clampStrength, DEFAULT_CHAT_THEME, NO_THEME, STRENGTH_RANGE } from '@shared/chat-themes'
import { useSyncEffect } from '@/lib/hooks'
import { useApp } from '@/lib/store'
import { ModelPicker } from '@/components/ModelPicker'
import { Select, Switch, confirmAction } from '@/components/ui'
import { ArchivedChatsGroup } from './ArchivedChatsGroup'
import { FormattingSection } from './Code'
import { OutputDensityRow } from './DisplayAndGuardrails'
import { Group, Row } from './parts'

export function ChatSection({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  return (
    <>
      <Group>
        <OutputDensityRow />
        <Row label="Summarise long conversations" track="autoCompact" hint="When a chat nears the model's limit, older turns are replaced by a summary.">
          <Switch checked={settings.autoCompact} onChange={(autoCompact) => void update({ autoCompact })} />
        </Row>
        <Row label="Name chats with AI" track="aiTitles" hint="Give each chat a short title after the first answer.">
          <Switch checked={settings.aiTitles} onChange={(aiTitles) => void update({ aiTitles })} />
        </Row>
        {settings.aiTitles && (
          <Row label="Title model">
            <ModelPicker className="w-72 mobile:w-full" value={settings.titleModel} onChange={(titleModel) => void update({ titleModel })} allowNone noneLabel="Same as the chat" />
          </Row>
        )}
        <BackgroundRows settings={settings} />
      </Group>
      <FormattingSection settings={settings} />
      <ArchivedChatsGroup />
    </>
  )
}

function BackgroundRows({ settings }: { settings: Settings }) {
  const update = useApp((s) => s.updateSettings)
  const themes = allThemes(settings.chatThemes)
  const active = settings.chatTheme === NO_THEME ? NO_THEME : (activeTheme(settings.chatTheme, settings.chatThemes)?.id ?? NO_THEME)
  const saved = clampStrength(settings.chatThemeStrength)
  const [strength, setStrength] = useState(saved)
  useSyncEffect(() => setStrength(saved), [saved])
  const commit = () => strength !== saved && void update({ chatThemeStrength: strength })
  const custom = themes.filter((t) => !t.builtin)
  return (
    <>
      <Row label="Background" track="chatTheme" hint="An animated background behind the conversation. Ask a chat to make a new theme or adjust one, like “make the background slower and blue”. It stays still when your system is set to reduce motion.">
        <Select className="w-56 mobile:w-full" aria-label="Chat background" value={active} onChange={(e) => void update({ chatTheme: e.target.value })}>
          {themes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
          <option value={NO_THEME}>None</option>
        </Select>
      </Row>
      {active !== NO_THEME && (
        <Row label="Strength" track="chatThemeStrength" hint="How much of the background shows behind the chat.">
          <div className="flex w-56 items-center gap-3 mobile:w-full">
            <input
              type="range"
              aria-label="Background strength"
              min={STRENGTH_RANGE[0] * 100}
              max={STRENGTH_RANGE[1] * 100}
              step={5}
              value={Math.round(strength * 100)}
              onChange={(e) => setStrength(Number(e.target.value) / 100)}
              onPointerUp={commit}
              onKeyUp={commit}
              onBlur={commit}
              className="min-w-0 flex-1 accent-crimson"
            />
            <span className="w-10 text-right text-caption tabular-nums text-muted">{Math.round(strength * 100)}%</span>
          </div>
        </Row>
      )}
      {custom.length > 0 && (
        <Row label="Your themes" hint="Made here or by a chat. The built-in ones can't be deleted." stacked>
          <div className="flex flex-wrap gap-1.5">
            {custom.map((t) => (
              <span key={t.id} className="flex items-center gap-1.5 rounded-full border border-line bg-elev py-0.5 pl-1.5 pr-1 text-caption">
                <span className="flex overflow-hidden rounded-full" aria-hidden="true">
                  {t.colors.map((c) => (
                    <span key={c} className="h-3 w-2" style={{ background: c }} />
                  ))}
                </span>
                <span className="text-muted">{t.name}</span>
                <button
                  type="button"
                  aria-label={`Delete the ${t.name} theme`}
                  title="Delete"
                  onClick={async () => {
                    if (!(await confirmAction(`Delete the “${t.name}” theme?`, { title: 'Delete theme?', danger: true, confirmLabel: 'Delete' }))) return
                    await update({ chatThemes: settings.chatThemes.filter((x) => x.id !== t.id), ...(settings.chatTheme === t.id ? { chatTheme: DEFAULT_CHAT_THEME } : {}) })
                  }}
                  className="flex h-5 w-5 items-center justify-center rounded-full text-dim hover:bg-elev-2 hover:text-fg"
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        </Row>
      )}
    </>
  )
}
