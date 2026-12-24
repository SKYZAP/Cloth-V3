import { warned } from '@shared/failures'
import { api } from './api'
import { useCachedState } from './cache'
import { useSyncEffect } from './hooks'

export function useComputerWord(wanted: boolean): string | null {
  const [platform, setPlatform] = useCachedState<string | null>('computer:platform', null)
  useSyncEffect(() => {
    if (wanted) void api.app.info().then((i) => setPlatform(i.platform), warned('reading what computer this is'))
  }, [wanted, setPlatform])
  return platform && (platform === 'darwin' ? 'Mac' : 'PC')
}
