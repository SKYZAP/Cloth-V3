import type { Button, Input, Point } from './input'
import type { ScreenDisplay } from './coords'
import type { Shot } from './screen'
import { ComputerController, type ComputerHost } from './tool'

export interface XvfbContainerConfig {
  containerName: string
  image?: string
  width?: number
  height?: number
  display?: string
  vncPort?: number
}

export interface ContainerExecResult {
  code: number
  stdout: string
  stderr: string
}

export type ContainerExec = (args: string[]) => Promise<ContainerExecResult>

const BUTTON_NUM: Record<Button, number> = { left: 1, middle: 2, right: 3 }

/**
 * Docker CLI arguments to launch an isolated headless GUI container running Xvfb + fluxbox + x11vnc + noVNC.
 * Strictly binds noVNC to 127.0.0.1 so unattended automations never expose the virtual desktop to the LAN.
 */
export function buildXvfbRunArgs(cfg: XvfbContainerConfig): { args: string[]; novncUrl: string; display: string } {
  const width = cfg.width ?? 1280
  const height = cfg.height ?? 720
  const display = cfg.display ?? ':99'
  const vncPort = cfg.vncPort ?? 6080
  const image = cfg.image ?? 'dorowu/ubuntu-desktop-lxde-vnc:latest'
  const boot = [
    `Xvfb ${display} -screen 0 ${width}x${height}x24 -ac &`,
    `sleep 0.5`,
    `DISPLAY=${display} fluxbox >/dev/null 2>&1 &`,
    `x11vnc -display ${display} -nopw -forever -shared -rfbport 5900 >/dev/null 2>&1 &`,
    `websockify --web=/usr/share/novnc/ 6080 localhost:5900 >/dev/null 2>&1 &`,
    `tail -f /dev/null`
  ].join(' ')
  const args = [
    'run',
    '-d',
    '--rm',
    '--name',
    cfg.containerName,
    '-e',
    `DISPLAY=${display}`,
    '-e',
    `RESOLUTION=${width}x${height}`,
    '-p',
    `127.0.0.1:${vncPort}:6080`,
    '--shm-size=1g',
    image,
    'sh',
    '-c',
    boot
  ]
  return { args, novncUrl: `http://127.0.0.1:${vncPort}/vnc.html?autoconnect=true&resize=scale`, display }
}

/**
 * Create a `ComputerController` that drives an isolated Docker Xvfb virtual display via `xdotool` and `scrot`,
 * leaving the user's host mouse, keyboard, and windows completely untouched.
 */
export function createContainerComputerController(opts: {
  containerName: string
  exec: ContainerExec
  width?: number
  height?: number
  display?: string
  vncPort?: number
}): { controller: ComputerController; novncUrl: string } {
  const width = opts.width ?? 1280
  const height = opts.height ?? 720
  const display = opts.display ?? ':99'
  const vncPort = opts.vncPort ?? 6080
  const novncUrl = `http://127.0.0.1:${vncPort}/vnc.html?autoconnect=true&resize=scale`

  const runIn = async (cmd: string): Promise<string> => {
    const res = await opts.exec(['exec', '-e', `DISPLAY=${display}`, opts.containerName, 'sh', '-c', cmd])
    if (res.code !== 0) throw new Error(res.stderr.trim() || `Container GUI command failed (${res.code})`)
    return res.stdout
  }

  let cursor: Point = { x: Math.round(width / 2), y: Math.round(height / 2) }

  const input: Input = {
    move: async (x, y) => {
      cursor = { x: Math.round(x), y: Math.round(y) }
      await runIn(`xdotool mousemove ${cursor.x} ${cursor.y}`)
    },
    down: async (button) => {
      await runIn(`xdotool mousedown ${BUTTON_NUM[button]}`)
    },
    up: async (button) => {
      await runIn(`xdotool mouseup ${BUTTON_NUM[button]}`)
    },
    click: async (button, count) => {
      await runIn(`xdotool click --repeat ${Math.max(1, count)} ${BUTTON_NUM[button]}`)
    },
    drag: async (from, to) => {
      cursor = { x: Math.round(to.x), y: Math.round(to.y) }
      await runIn(`xdotool mousemove ${Math.round(from.x)} ${Math.round(from.y)} mousedown 1 mousemove ${cursor.x} ${cursor.y} mouseup 1`)
    },
    scroll: async (dx, dy, at) => {
      const move = at ? `mousemove ${Math.round(at.x)} ${Math.round(at.y)} ` : ''
      const cmds: string[] = []
      if (dy !== 0) cmds.push(`click --repeat ${Math.abs(dy)} ${dy > 0 ? 5 : 4}`)
      if (dx !== 0) cmds.push(`click --repeat ${Math.abs(dx)} ${dx > 0 ? 7 : 6}`)
      if (cmds.length) await runIn(`xdotool ${move}${cmds.join(' ')}`)
    },
    typeText: async (text) => {
      const safe = text.replace(/'/g, "'\\''")
      await runIn(`xdotool type --delay 12 -- '${safe}'`)
    },
    key: async (combo, repeat = 1) => {
      const safe = combo.replace(/[^a-zA-Z0-9_+-]/g, '')
      await runIn(`xdotool key --repeat ${Math.max(1, repeat)} ${safe}`)
    },
    holdKey: async (combo, seconds) => {
      const safe = combo.replace(/[^a-zA-Z0-9_+-]/g, '')
      await runIn(`xdotool keydown ${safe} && sleep ${Math.max(0.05, Math.min(seconds, 10))} && xdotool keyup ${safe}`)
    },
    cursor: async () => ({ ...cursor }),
    releaseAll: async () => {
      await runIn('xdotool mouseup 1 mouseup 2 mouseup 3').catch(() => undefined)
    }
  }

  const screenDisplay: ScreenDisplay = {
    id: 0,
    primary: true,
    bounds: { x: 0, y: 0, width, height },
    scaleFactor: 1,
    os: { x: 0, y: 0, width, height },
    pixels: { width, height },
    shot: { width, height }
  }

  const host: ComputerHost = {
    permissions: async () => null,
    begin: async () => {},
    end: () => {},
    clothWindowAt: () => false,
    clothFocused: () => false,
    stopKeys: () => 'Stop button'
  }

  const capture = async (): Promise<Shot> => {
    const b64 = (await runIn('scrot -z -o /tmp/cloth_shot.png && base64 -w0 /tmp/cloth_shot.png')).trim()
    return { data: b64, mimeType: 'image/png', width, height, thumbnail: `data:image/png;base64,${b64}` }
  }

  const controller = new ComputerController({
    platform: 'linux',
    input: async () => input,
    displays: () => [screenDisplay],
    capture,
    zoom: async () => capture(),
    host
  })

  return { controller, novncUrl }
}
