import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fromOs, type ScreenDisplay } from './coords'

const execFileAsync = promisify(execFile)

export interface UiElement {
  name: string
  role: string
  /** Bounding box [x0, y0, x1, y1] in screenshot coordinates. */
  rect: [number, number, number, number]
  /** Clickable center [x, y] in screenshot coordinates. */
  center: [number, number]
}

interface RawElement {
  name?: string
  role?: string
  x?: number
  y?: number
  w?: number
  h?: number
}

const WIN_UIA_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($root -ne $null) {
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $win = $root
  while ($win -ne $null -and $win.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) {
    $parent = $walker.GetParent($win)
    if ($parent -eq $null -or $parent -eq [System.Windows.Automation.AutomationElement]::RootElement) { break }
    $win = $parent
  }
  if ($win -ne $null) { $root = $win }
}
if ($root -eq $null) { Write-Output '[]'; exit 0 }
$cond = [System.Windows.Automation.Condition]::TrueCondition
$all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$out = @()
for ($i = 0; $i -lt $all.Count -and $out.Count -lt 80; $i++) {
  $el = $all.Item($i)
  $cur = $el.Current
  if ($cur.IsOffscreen) { continue }
  $r = $cur.BoundingRectangle
  if ([double]::IsInfinity($r.Width) -or $r.Width -lt 4 -or $r.Height -lt 4) { continue }
  $name = ($cur.Name -as [string])
  if ([string]::IsNullOrWhiteSpace($name)) { continue }
  $role = $cur.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
  $out += [pscustomobject]@{ name = $name.Substring(0, [Math]::Min(120, $name.Length)); role = $role; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height }
}
$out | ConvertTo-Json -Compress
`

const MAC_AX_SCRIPT = `
tell application "System Events"
  set frontApp to first application process whose frontmost is true
  set outList to {}
  try
    set uiElems to entire contents of front window of frontApp
    repeat with el in uiElems
      if (count of outList) >= 60 then exit repeat
      try
        set n to name of el
        if n is not missing value and n is not "" then
          set r to role of el
          set p to position of el
          set s to size of el
          set end of outList to (n & "||" & r & "||" & (item 1 of p) & "||" & (item 2 of p) & "||" & (item 1 of s) & "||" & (item 2 of s))
        end if
      end try
    end repeat
  end try
  return outList
end tell
`

function mapElements(raw: RawElement[], display: ScreenDisplay, query?: string): UiElement[] {
  const q = query?.trim().toLowerCase()
  const out: UiElement[] = []
  for (const item of raw) {
    const name = String(item.name ?? '').trim()
    if (!name) continue
    if (q && !`${name} ${item.role ?? ''}`.toLowerCase().includes(q)) continue
    const x = Number(item.x ?? 0)
    const y = Number(item.y ?? 0)
    const w = Math.max(1, Number(item.w ?? 0))
    const h = Math.max(1, Number(item.h ?? 0))
    const tl = fromOs(display, { x, y })
    const br = fromOs(display, { x: x + w, y: y + h })
    const center = fromOs(display, { x: x + w / 2, y: y + h / 2 })
    if (!center) continue
    const rect: [number, number, number, number] = [tl?.[0] ?? center[0], tl?.[1] ?? center[1], br?.[0] ?? center[0], br?.[1] ?? center[1]]
    out.push({ name, role: String(item.role ?? 'element'), rect, center })
  }
  return out
}

/**
 * Inspect interactive UI Accessibility elements on the active OS window (Windows UIAutomation / macOS AX)
 * and project their coordinates into the active display's screenshot coordinate space.
 */
export async function inspectUiTree(display: ScreenDisplay, query?: string, platform: NodeJS.Platform = process.platform): Promise<UiElement[]> {
  try {
    if (platform === 'win32') {
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_UIA_SCRIPT], { timeout: 6000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
      const trimmed = stdout.trim()
      if (!trimmed) return []
      const parsed = JSON.parse(trimmed) as RawElement | RawElement[]
      return mapElements(Array.isArray(parsed) ? parsed : [parsed], display, query)
    }
    if (platform === 'darwin') {
      const { stdout } = await execFileAsync('osascript', ['-e', MAC_AX_SCRIPT], { timeout: 6000, maxBuffer: 2 * 1024 * 1024 })
      const raw: RawElement[] = stdout
        .split(', ')
        .map((line) => line.trim().split('||'))
        .filter((parts) => parts.length === 6)
        .map(([name, role, x, y, w, h]) => ({ name, role, x: Number(x), y: Number(y), w: Number(w), h: Number(h) }))
      return mapElements(raw, display, query)
    }
  } catch {
    /* unsupported platform or permission error — return empty gracefully */
  }
  return []
}
