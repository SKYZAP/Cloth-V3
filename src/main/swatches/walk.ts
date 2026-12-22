import type { Box, LevelInfo } from '../toolkit3d/level'
import type { BrowserWindow } from 'electron'

export interface WalkOptions {
  seconds?: number
  start?: string
  level?: Pick<LevelInfo, 'colliders' | 'bounds' | 'height'>
}

export interface WalkSample {
  t: number
  x: number
  y: number
  z: number
}

export interface WalkRun {
  samples: WalkSample[]
  frames: number[]
  hasHook: boolean
  pictureMoved: boolean
  stuck: { x: number; z: number }[]
}

export interface WalkReport extends WalkRun {
  metres: number
  inside: { x: number; z: number }[]
  outside: number
  coverage: number | null
  medianMs: number
  slowMs: number
}

export type WalkPage = (url: string, opts: WalkOptions) => Promise<{ run: WalkRun; errors: string[] }>

const inBox = (b: Box, x: number, y: number, z: number): boolean => x > b.min[0] + 0.01 && x < b.max[0] - 0.01 && z > b.min[2] + 0.01 && z < b.max[2] - 0.01 && y > b.min[1] && y < b.max[1]

export function judgeWalk(run: WalkRun, level: WalkOptions['level']): WalkReport {
  const inside: { x: number; z: number }[] = []
  const seen = new Set<string>()
  let metres = 0
  let outside = 0
  run.samples.forEach((s, i) => {
    const prev = run.samples[i - 1]
    if (prev) metres += Math.hypot(s.x - prev.x, s.z - prev.z)
    seen.add(`${Math.floor(s.x)},${Math.floor(s.z)}`)
    if (!level) return
    const { min, max } = level.bounds
    if (s.x < min[0] || s.x > max[0] || s.z < min[1] || s.z > max[1] || s.y < -0.5 || s.y > level.height + 0.5) outside++
    else if (level.colliders.some((b) => inBox(b, s.x, Math.max(0.3, Math.min(level.height - 0.1, s.y)), s.z)) && inside.every((o) => Math.hypot(o.x - s.x, o.z - s.z) > 0.5)) inside.push({ x: s.x, z: s.z })
  })
  let coverage: number | null = null
  if (level) {
    const { min, max } = level.bounds
    let open = 0
    let reached = 0
    for (let z = Math.floor(min[1]); z < max[1]; z++) {
      for (let x = Math.floor(min[0]); x < max[0]; x++) {
        const [cx, cz] = [x + 0.5, z + 0.5]
        if (cx < min[0] || cx > max[0] || cz < min[1] || cz > max[1] || level.colliders.some((b) => inBox(b, cx, 1, cz))) continue
        open++
        if (seen.has(`${x},${z}`)) reached++
      }
    }
    coverage = open ? reached / open : null
  }
  const sorted = [...run.frames].sort((a, b) => a - b)
  const pick = (f: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))] ?? 0
  return { ...run, metres, inside, outside, coverage, medianMs: pick(0.5), slowMs: pick(0.99) }
}

export function walkText(name: string, r: WalkReport, errors: string[], hasLevel: boolean): string {
  const place = (list: { x: number; z: number }[]): string => list.slice(0, 6).map((p) => `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`).join(' ')
  const problems: string[] = []
  if (!r.frames.length) problems.push('the page drew no frames')
  if (r.hasHook && r.metres < 1) problems.push('holding W did not move the player')
  if (!r.hasHook && !r.pictureMoved) problems.push('holding W did not change the picture')
  if (r.inside.length) problems.push(`the player was inside a wall in ${r.inside.length} place${r.inside.length === 1 ? '' : 's'}: ${place(r.inside)}`)
  if (r.outside) problems.push(`the player left the level in ${r.outside} samples`)
  if (r.stuck.length) problems.push(`the player got stuck in ${r.stuck.length} place${r.stuck.length === 1 ? '' : 's'}: ${place(r.stuck)}`)
  if (errors.length) problems.push(`${errors.length} console error${errors.length === 1 ? '' : 's'}`)
  return [
    problems.length ? `PROBLEMS in ${name}: ${problems.join('; ')}` : `OK walked ${name} with no problems found`,
    r.hasHook ? `Walked ${r.metres.toFixed(0)} m${r.coverage === null ? '' : `, reached ${Math.round(r.coverage * 100)}% of the open floor`}` : 'The page has no window.clothWalk, so distance, walls and stuck spots were not checked. Add window.clothWalk = { position: () => ({ x, y, z }), turn: (radians) => { … } }.',
    r.hasHook && !hasLevel ? 'Walls were not checked: pass level (the level.json from level_layout).' : '',
    r.frames.length ? `Frames: median ${r.medianMs.toFixed(1)} ms (${Math.round(1000 / Math.max(1, r.medianMs))} fps, the test window is capped at 60), slowest 1% ${r.slowMs.toFixed(1)} ms` : '',
    errors.length ? `Console errors:\n${errors.map((e) => `- ${e}`).join('\n')}` : 'Console errors: none.'
  ]
    .filter(Boolean)
    .join('\n')
}

const DRIVE = String.raw`async (seconds, start) => {
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  Element.prototype.requestPointerLock = async () => {};
  const hook = () => window.clothWalk;
  if (start) {
    const limit = performance.now() + 20000, button = () => document.querySelector(start);
    while (performance.now() < limit && (!button() || button().disabled)) await pause(100);
    if (!button()) return { failed: 'Nothing on the page matches ' + start };
    if (button().disabled) return { failed: start + ' stayed disabled for 20 s' };
    button().click();
    await pause(600);
  }
  const ready = performance.now() + 3000;
  while (!hook() && performance.now() < ready) await pause(100);
  const key = (type) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { code: 'KeyW', key: 'w', keyCode: 87, which: 87, bubbles: true, cancelable: true }));
  const run = { samples: [], frames: [], hasHook: !!hook(), pictureMoved: false, stuck: [] };
  const begin = performance.now(), end = begin + seconds * 1000, at = hook()?.position();
  let last = 0, bumps = 0, nextTurn = begin + 4000, mark = { x: at?.x ?? 0, z: at?.z ?? 0, t: begin };
  key('keydown');
  await new Promise((done) => {
    const limit = setTimeout(done, seconds * 1000 + 2000);
    const frame = (now) => {
      if (last) run.frames.push(now - last);
      last = now;
      const h = hook();
      if (h) {
        const p = h.position();
        run.samples.push({ t: now - begin, x: p.x, y: p.y, z: p.z });
        if (now - mark.t > 400) {
          if (Math.hypot(p.x - mark.x, p.z - mark.z) < 0.12) {
            if (++bumps === 10) run.stuck.push({ x: p.x, z: p.z });
            h.turn?.(bumps > 1 ? 0.8 : (Math.random() < 0.5 ? -1 : 1) * (0.9 + Math.random() * 1.2));
          } else {
            bumps = 0;
            if (now > nextTurn) { h.turn?.((Math.random() - 0.5) * 2); nextTurn = now + 2500 + Math.random() * 3000; }
          }
          mark = { x: p.x, z: p.z, t: now };
        }
      }
      if (now < end) requestAnimationFrame(frame);
      else { clearTimeout(limit); done(); }
    };
    requestAnimationFrame(frame);
  });
  key('keyup');
  return run;
}`

export async function walkIn(win: BrowserWindow, opts: WalkOptions): Promise<WalkRun> {
  const seconds = Math.max(3, Math.min(60, opts.seconds ?? 20))
  const shot = async (): Promise<Buffer> => (await win.webContents.capturePage()).resize({ width: 64 }).toBitmap()
  const before = await shot()
  const run = (await win.webContents.executeJavaScript(`(${DRIVE})(${seconds}, ${JSON.stringify(opts.start ?? '')})`, true)) as WalkRun & { failed?: string }
  if (run.failed) throw new Error(run.failed)
  const after = await shot()
  let changed = 0
  for (let i = 0; i < Math.min(before.length, after.length); i++) if (Math.abs(before[i] - after[i]) > 12) changed++
  return { ...run, pictureMoved: changed > before.length * 0.02 }
}
