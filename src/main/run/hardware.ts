import { totalmem } from 'node:os'
import type { EngineBackend, Hardware, RunDevice } from '@shared/types'

type Vendor = Hardware['gpus'][number]['vendor']

export function vendorOf(name: string): Vendor {
  if (/radeon|amd|\bati\b/i.test(name)) return 'amd'
  if (/nvidia|geforce|rtx|gtx|quadro|tesla/i.test(name)) return 'nvidia'
  if (/intel|arc\b|iris|uhd/i.test(name)) return 'intel'
  if (/apple|\bm\d\b/i.test(name)) return 'apple'
  return 'other'
}

export function recommendedBackend(gpus: Hardware['gpus'], platform: NodeJS.Platform = 'win32'): EngineBackend {
  if (platform === 'darwin') return 'metal'
  const main = gpus[0]
  if (!main) return 'cpu'
  return main.vendor === 'nvidia' ? 'cuda' : 'vulkan'
}

export const MAC_GPU_SHARE = 0.7

export function parseMacSysctl(stdout: string): Hardware['gpus'] {
  const [mem, ...rest] = stdout.trim().split('\n')
  const bytes = Number(mem)
  const chip = rest.join(' ').trim()
  if (!bytes || !/apple/i.test(chip)) return []
  return [{ name: `${chip} GPU`, totalMiB: Math.round((bytes / 1024 / 1024) * MAC_GPU_SHARE), freeMiB: null, vendor: 'apple' }]
}

export function fromDevices(devices: RunDevice[]): Hardware['gpus'] {
  const byName = new Map<string, Hardware['gpus'][number]>()
  for (const d of devices) {
    const name = d.description.replace(/\s*\(.*\)\s*$/, '').trim()
    const cur = byName.get(name)
    if (!cur || d.totalMiB > cur.totalMiB) byName.set(name, { name, totalMiB: d.totalMiB, freeMiB: d.freeMiB, vendor: vendorOf(name) })
  }
  return [...byName.values()].sort((a, b) => b.totalMiB - a.totalMiB)
}

export const WINDOWS_GPU_SCRIPT = `
$out = @()
Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
  if ($p.DriverDesc -and $p.'HardwareInformation.qwMemorySize') { $out += [pscustomobject]@{ name = $p.DriverDesc; bytes = [int64]$p.'HardwareInformation.qwMemorySize' } }
}
$out | ConvertTo-Json -Compress
`

export function parseWindowsGpus(stdout: string): Hardware['gpus'] {
  let items: unknown
  try {
    items = JSON.parse(stdout.trim() || '[]')
  } catch {
    return []
  }
  const list = (Array.isArray(items) ? items : [items]) as { name?: string; bytes?: number }[]
  const byName = new Map<string, Hardware['gpus'][number]>()
  for (const i of list) {
    if (!i?.name || !i.bytes) continue
    const totalMiB = Math.round(i.bytes / 1024 / 1024)
    if (totalMiB < 1024) continue
    const cur = byName.get(i.name)
    if (!cur || totalMiB > cur.totalMiB) byName.set(i.name, { name: i.name, totalMiB, freeMiB: null, vendor: vendorOf(i.name) })
  }
  return [...byName.values()].sort((a, b) => b.totalMiB - a.totalMiB)
}

export function parseNvidiaSmi(stdout: string): Hardware['gpus'] {
  const out: Hardware['gpus'] = []
  for (const line of stdout.split(/\r?\n/)) {
    const parts = line.split(',').map((s) => s.trim())
    if (parts.length < 2) continue
    const name = parts[0]
    const totalMiB = Number(parts[1])
    const freeMiB = parts[2] ? Number(parts[2]) : null
    if (name && Number.isFinite(totalMiB) && totalMiB >= 1024) {
      out.push({ name, totalMiB: Math.round(totalMiB), freeMiB: freeMiB !== null && Number.isFinite(freeMiB) ? Math.round(freeMiB) : null, vendor: vendorOf(name) })
    }
  }
  return out.sort((a, b) => b.totalMiB - a.totalMiB)
}

export function hardwareFrom(gpus: Hardware['gpus'], source: Hardware['source'], ramMiB = Math.round(totalmem() / 1024 / 1024), platform: NodeJS.Platform = process.platform): Hardware {
  return { gpus, ramMiB, recommendedBackend: recommendedBackend(gpus, platform), source: gpus.length ? source : 'none' }
}

function statPages(stdout: string, label: string): number | null {
  const m = new RegExp(`${label}:\\s+(\\d+)\\.`, 'i').exec(stdout)
  return m ? Number(m[1]) : null
}

export function parseMacVmStat(stdout: string): { usedMiB: number } | null {
  const pageMatch = /page size of (\d+) bytes/i.exec(stdout)
  const pageSize = pageMatch ? Number(pageMatch[1]) : 4096
  const wired = statPages(stdout, 'Pages wired down')
  if (wired === null || !Number.isFinite(pageSize) || pageSize <= 0) return null
  const anonymous = statPages(stdout, 'Anonymous pages')
  const purgeable = statPages(stdout, 'Pages purgeable') ?? 0
  const active = statPages(stdout, 'Pages active') ?? 0
  const compressor = statPages(stdout, 'Pages occupied by compressor') ?? 0
  const app = anonymous !== null ? Math.max(0, anonymous - purgeable) : active
  const usedMiB = Math.round(((app + wired + compressor) * pageSize) / 1024 / 1024)
  return usedMiB > 0 ? { usedMiB } : null
}
