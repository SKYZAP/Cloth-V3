import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const HIDDEN = '--hidden'

export const autostartFile = (env: NodeJS.ProcessEnv = process.env) => join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'cloth.desktop')

export function autostartEntry(program: string): string {
  const quoted = program.replace(/[\\"`$]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')
  return ['[Desktop Entry]', 'Type=Application', 'Name=Cloth', `Exec="${quoted}" ${HIDDEN}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n')
}

export function setAutostart(on: boolean, program: string, file = autostartFile()): void {
  if (!on) return rmSync(file, { force: true })
  const entry = autostartEntry(program)
  if (existsSync(file) && readFileSync(file, 'utf8') === entry) return
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, entry)
}
