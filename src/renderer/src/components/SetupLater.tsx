import { warned } from '@shared/failures'
import { LANGUAGES, mayAsk, type SetupExtra } from '@shared/onboarding'
import { api } from '@/lib/api'
import { useSyncEffect } from '@/lib/hooks'
import { isMobile } from '@/lib/platform'
import { useApp } from '@/lib/store'
import { useSetupAsk } from './setupAsk'

const IMPORT_PAGES = ['skills', 'agents', 'mcp', 'tools']

function remember(what: SetupExtra): void {
  const { settings, updateSettings } = useApp.getState()
  const state = settings?.onboarding
  if (state) void updateSettings({ onboarding: { ...state, asked: [...(state.asked ?? []), what] } }).catch(warned('saving the setup'))
}

function ask(what: SetupExtra, text: string, label: string, folder: string | null = null): void {
  remember(what)
  useApp.getState().toast(text, 'info', {
    label,
    run: () => {
      useSetupAsk.setState({ folder })
      useApp.getState().openOnboarding(what)
    }
  })
}

export function SetupLater() {
  const state = useApp((s) => s.settings?.onboarding ?? null)
  const noLanguages = useApp((s) => !!s.settings && !s.settings.languages.length)
  const chat = useApp((s) => (s.page === 'chat' ? s.activeChatId : null))
  const importPage = useApp((s) => IMPORT_PAGES.includes(s.page))
  const open = useApp((s) => s.onboarding.open)
  const askLanguages = !isMobile && !open && noLanguages && mayAsk(state, 'langs')
  const askImport = !isMobile && !open && importPage && mayAsk(state, 'import')

  useSyncEffect(() => {
    if (!state?.completedAt || !state.skipped.length) return
    void useApp.getState().updateSettings({ onboarding: { ...state, skipped: [] } }).catch(warned('saving the setup'))
  }, [state])

  useSyncEffect(() => {
    if (!askLanguages || !chat) return
    let on = true
    const look = async () => {
      const folder = (await api.chat.list()).find((c) => c.id === chat)?.workspace
      if (!folder) return
      const found = (await api.onboarding.scanFolder(folder)).languages.slice(0, 2).map((l) => LANGUAGES.find((x) => x.id === l.id)?.name ?? l.id)
      if (on && found.length) ask('langs', `This folder has ${found.join(' and ')} code. Turn on code help for it?`, 'Choose', folder)
    }
    void look().catch(warned('looking for code in the folder'))
    return () => {
      on = false
    }
  }, [askLanguages, chat])

  useSyncEffect(() => {
    if (!askImport) return
    let on = true
    void api.onboarding.importSources().then((list) => {
      const from = list.filter((s) => [...s.skills, ...s.agents, ...s.mcp].some((x) => !x.imported))
      if (on && from.length) ask('import', `Cloth found skills, agents or servers in ${from.map((s) => s.name).slice(0, 2).join(' and ')}. Copy them here?`, 'See them')
    }, warned('looking for other tools', undefined))
    return () => {
      on = false
    }
  }, [askImport])
  return null
}
