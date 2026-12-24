import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autostartEntry, autostartFile, setAutostart } from '../src/main/autostart'
import { trayItems } from '../src/main/tray-menu'

const labels = (items: ReturnType<typeof trayItems>) => items.flatMap((i) => (i === 'line' ? [] : [i.label.trim()]))

describe('the tray menu', () => {
  it('says nothing is running, and opens and quits Cloth', () => {
    const items = trayItems({ running: [], waiting: 0, missed: 0, next: null })
    expect(labels(items)).toEqual(['Open Cloth', 'Nothing is running', 'Quit Cloth'])
    expect(items.flatMap((i) => (i === 'line' || !i.action ? [] : [i.action]))).toEqual(['open', 'quit'])
  })

  it('names what is running, waiting, missed and next', () => {
    const now = new Date(2031, 2, 3, 8).getTime()
    const shown = labels(trayItems({ running: Array.from({ length: 8 }, (_, i) => `Job ${i + 1}`), waiting: 2, missed: 1, next: { name: 'Backups', at: now + 24 * 3_600_000 } }, now))
    expect(shown).toContain('Job 6')
    expect(shown).not.toContain('Job 7')
    expect(shown).toEqual(expect.arrayContaining(['2 more', '2 waiting for your answer', '1 missed run']))
    expect(shown.find((l) => l.startsWith('Next: Backups'))).toContain('tomorrow')
  })
})

describe('opening at login on Linux', () => {
  it('writes an entry that starts hidden, and removes it', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cloth-autostart-')), 'autostart', 'cloth.desktop')
    setAutostart(true, '/opt/My Apps/cloth', file)
    expect(readFileSync(file, 'utf8')).toContain('Exec="/opt/My Apps/cloth" --hidden')
    setAutostart(false, '/opt/My Apps/cloth', file)
    setAutostart(false, '/opt/My Apps/cloth', file)
    expect(existsSync(file)).toBe(false)
  })

  it('escapes a percent sign in the path, and follows XDG_CONFIG_HOME', () => {
    expect(autostartEntry('/opt/50%/cloth')).toContain('Exec="/opt/50%%/cloth"')
    expect(autostartFile({ XDG_CONFIG_HOME: '/cfg' })).toBe(join('/cfg', 'autostart', 'cloth.desktop'))
  })
})
