#!/usr/bin/env node
// control-cloth: launch, check, drive and tear down an ISOLATED Cloth instance for verification.
//
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs up            # desktop app + mock LLM
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs doctor
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs mobile-up     # phone web UI in headless Chrome, paired
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs android-up <AVD> [--size WxH --density D]
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs pair <target>   # re-pair a phone target with a fresh code
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs shot|aria|text|eval|click|fill|nav <target> ...
//   node .claude/skills/verify-cloth/scripts/control-cloth.mjs down          # kills only what `up` started
//
// Targets: desktop | web-mobile | android:<serial>. State lives in .cloth-dev/verify/current.json.
// Evidence lives in .cloth-dev/verify/<run>/evidence and survives `down`.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Cdp, findTarget, sleep } from './cdp.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../../..')
const base = join(root, '.cloth-dev', 'verify')
const stateFile = join(base, 'current.json')
const SDK = process.env.ANDROID_HOME ?? join(homedir(), 'Library/Android/sdk')
const ADB = join(SDK, 'platform-tools/adb')
const EMULATOR = join(SDK, 'emulator/emulator')
const CHROME = process.env.CHROME_BIN ?? (process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe') : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')

// Ports chosen to never collide with the user's own Cloth (MCP 7811, phone 7812, swatches 7841).
export const PORTS = { cdpDesktop: 9333, cdpMobileWeb: 9334, cdpAndroidBase: 9340, mcp: 7911, remote: 7912, swatch: 7941, mock: 5155, mobileVite: 5290 }

const load = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : null)
const save = (s) => writeFileSync(stateFile, JSON.stringify(s, null, 2))
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const log = (...a) => console.log('[control-cloth]', ...a)
const WIN = process.platform === 'win32'

export function listeningPids(port) {
  if (WIN) {
    const out = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' }).stdout ?? ''
    const rows = out.split(/\r?\n/).map((l) => l.trim().split(/\s+/))
    return [...new Set(rows.filter((c) => c[3] === 'LISTENING' && c[1]?.endsWith(':' + port)).map((c) => c[4]))]
  }
  return (spawnSync('lsof', ['-iTCP:' + port, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout ?? '').trim().split('\n').filter(Boolean)
}

function stopTree(pid) {
  if (WIN) return spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  try { process.kill(-pid, 'SIGTERM') } catch { try { process.kill(pid, 'SIGTERM') } catch {} }
}

async function portUp(port) {
  try { await fetch(`http://127.0.0.1:${port}/json/version`); return true } catch { return false }
}

function adb(serial, ...args) {
  return execFileSync(ADB, serial ? ['-s', serial, ...args] : args, { encoding: 'utf8' }).trim()
}

/** Resolves a target name to a CDP port + URL match. */
export function target(name, st = load()) {
  if (!st) throw new Error('no verification run: run `control-cloth up` first')
  if (name === 'desktop') return { port: PORTS.cdpDesktop, match: 'index.html' }
  if (name === 'web-mobile') return { port: PORTS.cdpMobileWeb, match: `:${PORTS.mobileVite}` }
  if (name.startsWith('android:')) {
    const a = st.android?.[name.slice(8)]
    if (!a) throw new Error(`${name} is not up: run android-up first`)
    return { port: a.cdpPort, match: '' }
  }
  throw new Error(`unknown target ${name}`)
}

export async function connect(name) {
  const t = target(name)
  return Cdp.connect(t.port, t.match)
}

async function up() {
  const prev = load()
  if (prev && alive(prev.pids?.electron)) throw new Error(`run ${prev.run} is still up (electron pid ${prev.pids.electron}); run \`down\` first`)
  for (const p of [PORTS.cdpDesktop, PORTS.mcp, PORTS.remote, PORTS.mock]) {
    const busy = listeningPids(p).join(',')
    if (busy) throw new Error(`port ${p} is already in use by pid ${busy}; refusing to share it`)
  }
  const run = process.env.VERIFY_RUN ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const dir = join(base, run)
  const home = join(dir, 'home')
  mkdirSync(join(home, 'config'), { recursive: true })
  mkdirSync(join(dir, 'evidence'), { recursive: true })
  // Seed: our own ports, phone server on, first-run setup left fresh (the onboarding feature drives it).
  writeFileSync(join(home, 'config', 'settings.json'), JSON.stringify({
    mcpPort: PORTS.mcp, remotePort: PORTS.remote, remoteEnabled: true, remoteKeepAwake: false, swatchPort: PORTS.swatch,
    examplesLoaded: true
  }, null, 2))
  if (!existsSync(join(root, 'out/main/index.js'))) spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: WIN })

  const electron = (await import(pathToFileURL(join(root, 'node_modules/electron/index.js')).href)).default
  const mockLog = openSync(join(dir, 'mock-llm.log'), 'a')
  const mock = spawn(process.execPath, [join(root, 'scripts/mock-llm.mjs'), String(PORTS.mock)], { stdio: ['ignore', mockLog, mockLog], detached: true, windowsHide: true })
  const appLog = openSync(join(dir, 'electron.log'), 'a')
  // macOS marks a window behind others as hidden; Chromium then pauses animation frames and enter animations
  // (dialogs, confirms) stay at opacity 0 and block clicks. These switches keep the window rendering like a visible one.
  const app = spawn(electron, ['.', `--remote-debugging-port=${PORTS.cdpDesktop}`, '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling'], {
    cwd: root, detached: true, stdio: ['ignore', appLog, appLog],
    env: { ...process.env, CLOTH_HOME: home, CLOTH_PAIR_FILE: join(dir, 'pair.txt'), CLOTH_SPLASH_DELAY: '0', ELECTRON_ENABLE_LOGGING: '1' }
  })
  mock.unref(); app.unref()
  save({ run, dir, home, pids: { electron: app.pid, mock: mock.pid }, android: {}, startedAt: Date.now() })
  log(`run ${run}: electron pid ${app.pid}, mock-llm pid ${mock.pid}`)

  // Ready = the main window's renderer is up, the bridge answers and the sidebar nav is drawn.
  const end = Date.now() + 60000
  while (Date.now() < end && !(await portUp(PORTS.cdpDesktop))) await sleep(300)
  let c
  while (Date.now() < end) {
    try { if (await findTarget(PORTS.cdpDesktop, 'index.html')) { c = await Cdp.connect(PORTS.cdpDesktop, 'index.html'); break } } catch {}
    await sleep(400)
  }
  if (!c) throw new Error('desktop window never appeared; see ' + join(dir, 'electron.log'))
  await c.waitFor(`!!window.cloth && [...document.querySelectorAll('nav button, nav a')].some((b) => /Settings|Models|Automations|Dashboard/.test(b.textContent + b.getAttribute('aria-label')))`, { timeout: 45000, what: 'sidebar nav ready' })
  await c.waitFor(`window.cloth.invoke('settings.get', []).then(({ value: s }) => s.mcpPort === ${PORTS.mcp})`, { timeout: 15000, what: 'isolated settings loaded' })
  c.close()
  // The pairing file is written once services are ready.
  const pairEnd = Date.now() + 20000
  while (Date.now() < pairEnd && !existsSync(join(dir, 'pair.txt'))) await sleep(300)
  log('ready: desktop window usable' + (existsSync(join(dir, 'pair.txt')) ? ', pairing link written' : ' (no pairing link yet)'))
}

async function doctor() {
  const st = load()
  const rows = []
  const ok = (name, pass, detail = '') => rows.push(`${pass ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!st) { console.log('FAIL no run state; run `up`'); process.exit(1) }
  ok('run', true, st.run)
  ok('electron alive', alive(st.pids.electron), `pid ${st.pids.electron}`)
  ok('mock-llm alive', alive(st.pids.mock), `pid ${st.pids.mock}`)
  try {
    const r = await fetch(`http://127.0.0.1:${PORTS.mock}/v1/models`); ok('mock-llm answers', r.ok, `:${PORTS.mock}`)
  } catch (e) { ok('mock-llm answers', false, e.message) }
  const owner = listeningPids(PORTS.cdpDesktop)
  ok('CDP port owned by our electron tree', owner.length > 0, `pids ${owner.join(',')}`)
  try {
    const c = await connect('desktop')
    const info = await c.eval(`window.cloth.invoke('settings.get', []).then(({ value: s }) => ({ mcpPort: s.mcpPort, remotePort: s.remotePort, url: location.href, title: document.title }))`)
    const vis = await c.eval(`document.visibilityState`)
    ok('window renders as visible', vis === 'visible', `visibilityState ${vis}${vis !== 'visible' ? ' — animations are paused; relaunch with `down` + `up`' : ''}`)
    ok('isolated settings', info.mcpPort === PORTS.mcp && info.remotePort === PORTS.remote, JSON.stringify(info))
    const v = await c.eval(`window.cloth.invoke('app.info', []).then((r) => r.value?.version ?? r.error)`).catch(() => null)
    ok('app version', true, String(v ?? 'n/a'))
    c.close()
  } catch (e) { ok('desktop renderer reachable', false, e.message) }
  if (st.pids.vite) ok('mobile vite alive', alive(st.pids.vite), `:${PORTS.mobileVite}`)
  if (st.pids.chrome) ok('headless chrome alive', alive(st.pids.chrome), `CDP :${PORTS.cdpMobileWeb}`)
  for (const [serial, a] of Object.entries(st.android ?? {})) {
    let dev = false
    try { dev = adb(serial, 'get-state') === 'device' } catch {}
    ok(`android ${serial} (${a.avd}${a.size ? ' @' + a.size : ''})`, dev && (await portUp(a.cdpPort)), `webview CDP :${a.cdpPort}`)
  }
  console.log(rows.join('\n'))
  if (rows.some((r) => r.startsWith('FAIL'))) process.exit(1)
}

/** A fresh one-time pairing link from the desktop (what Settings › Phone › Pair a phone shows as a QR). */
async function freshPairLink() {
  const d = await connect('desktop')
  const r = await d.eval(`window.cloth.invoke('remote.pair', []).then((r) => r.value?.link ?? r.error)`)
  d.close()
  if (!String(r).startsWith('cloth://')) throw new Error('remote.pair failed: ' + r)
  return r
}

/** Pastes the desktop's pairing link into the phone UI's Connect screen, as a user would. */
async function pairPhone(c, link) {
  await c.waitFor(`document.body.innerText.length > 0`, { timeout: 20000 })
  const onConnect = await c.eval(`/Scan pairing code|Paste code instead/.test(document.body.innerText) || !!document.querySelector('textarea[placeholder^="Paste the pairing code"]')`)
  if (!onConnect) return 'already-paired'
  // Connect screen: a "Paste code"/"Enter code" affordance leading to a textbox.
  for (const n of ['Paste a code', 'Paste code', 'Enter code', 'Paste']) {
    if (await c.locate('button', n)) { await c.click('button', n); break }
  }
  await c.fill('textbox', 'Paste the pairing code', link, { timeout: 8000 })
  // On Android a tap while the keyboard is up only closes it: blur first, and tap again if still on Connect.
  const tapConnect = async () => {
    await c.eval(`document.activeElement?.blur()`)
    await sleep(700)
    for (const n of ['Connect', 'Pair']) {
      if (await c.locate('button', n, { exact: true })) { await c.click('button', n, { exact: true }); break }
    }
  }
  const stillThere = `!!document.querySelector('textarea[placeholder^="Paste the pairing code"]')`
  await tapConnect()
  await sleep(4000)
  if (await c.eval(stillThere) && !(await c.eval(`/refused|expired|couldn.t reach/i.test(document.body.innerText)`))) await tapConnect()
  await c.waitFor(`(() => { const t = document.body.innerText; if (/refused|expired|couldn.t reach/i.test(t)) throw new Error(t.match(/.*(refused|expired|couldn.t reach).*/i)[0]); return !document.querySelector('textarea[placeholder^="Paste the pairing code"]') && !/Scan pairing code/.test(t) })()`, { timeout: 30000, what: 'phone shell after pairing' })
  return 'paired'
}

async function mobileUp() {
  const st = load()
  if (!st) throw new Error('run `up` first')
  const viteLog = openSync(join(st.dir, 'mobile-vite.log'), 'a')
  const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--config', 'vite.mobile.config.ts', '--port', String(PORTS.mobileVite), '--strictPort'], { cwd: root, detached: true, stdio: ['ignore', viteLog, viteLog] })
  vite.unref()
  let end = Date.now() + 40000
  while (Date.now() < end) { try { if ((await fetch(`http://127.0.0.1:${PORTS.mobileVite}/mobile.html`)).ok) break } catch {} await sleep(400) }
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORTS.cdpMobileWeb}`, `--user-data-dir=${join(st.dir, 'chrome-profile')}`, '--no-first-run', '--no-default-browser-check', '--window-size=412,915', `http://127.0.0.1:${PORTS.mobileVite}/mobile.html`], { detached: true, stdio: 'ignore' })
  chrome.unref()
  st.pids.vite = vite.pid; st.pids.chrome = chrome.pid; save(st)
  end = Date.now() + 20000
  while (Date.now() < end && !(await findTarget(PORTS.cdpMobileWeb, `:${PORTS.mobileVite}`).catch(() => null))) await sleep(300)
  const c = await Cdp.connect(PORTS.cdpMobileWeb, `:${PORTS.mobileVite}`)
  await c.viewport(412, 915, { mobile: true, scale: 2.625 })
  await c.send('Page.reload')
  await sleep(2500)
  log('phone web UI:', await pairPhone(c, await freshPairLink()))
  c.close()
}

async function androidUp(avd, opts) {
  const st = load()
  if (!st) throw new Error('run `up` first')
  let serial = adb(null, 'devices').split('\n').slice(1).map((l) => l.split('\t')[0]).find((s) => s && (() => { try { return adb(s, 'emu', 'avd', 'name').split('\n')[0].trim() === avd } catch { return false } })())
  if (!serial) {
    const emLog = openSync(join(st.dir, `emulator-${avd}.log`), 'a')
    const em = spawn(EMULATOR, ['-avd', avd, '-no-snapshot-save', '-no-boot-anim', '-netdelay', 'none', '-netspeed', 'full'], { detached: true, stdio: ['ignore', emLog, emLog] })
    em.unref()
    st.pids[`emulator-${avd}`] = em.pid; save(st)
    const end = Date.now() + 240000
    while (Date.now() < end && !serial) {
      await sleep(3000)
      for (const s of adb(null, 'devices').split('\n').slice(1).map((l) => l.split('\t')[0]).filter(Boolean)) {
        try { if (adb(s, 'emu', 'avd', 'name').split('\n')[0].trim() === avd) serial = s } catch {}
      }
    }
    if (!serial) throw new Error(`emulator ${avd} never appeared`)
    log(`${avd} started as ${serial}; waiting for boot`)
  }
  const end = Date.now() + 240000
  while (Date.now() < end) { try { if (adb(serial, 'shell', 'getprop', 'sys.boot_completed') === '1') break } catch {} await sleep(2000) }
  // Screen-size override simulates other phones on one emulator; `--reset-size` clears it.
  if (opts.size) adb(serial, 'shell', 'wm', 'size', opts.size); else adb(serial, 'shell', 'wm', 'size', 'reset')
  if (opts.density) adb(serial, 'shell', 'wm', 'density', opts.density); else adb(serial, 'shell', 'wm', 'density', 'reset')
  adb(serial, 'shell', 'settings', 'put', 'system', 'screen_off_timeout', '1800000')
  const apk = join(root, 'mobile/android/app/build/outputs/apk/debug/app-debug.apk')
  if (!existsSync(apk)) throw new Error('no debug APK: run `npm run mobile:apk` first')
  adb(serial, 'install', '-r', apk)
  adb(serial, 'shell', 'am', 'force-stop', 'dev.cloth.mobile')
  adb(serial, 'shell', 'monkey', '-p', 'dev.cloth.mobile', '-c', 'android.intent.category.LAUNCHER', '1')
  // Debug builds expose the WebView over a devtools socket; forward it to a local CDP port.
  let sock = ''
  const sEnd = Date.now() + 30000
  while (Date.now() < sEnd && !sock) {
    await sleep(1000)
    const pid = (() => { try { return adb(serial, 'shell', 'pidof', 'dev.cloth.mobile') } catch { return '' } })()
    if (pid) sock = adb(serial, 'shell', 'cat', '/proc/net/unix').split('\n').map((l) => l.trim().split(/\s+/).pop()).find((n) => n === `@webview_devtools_remote_${pid}`) ?? ''
  }
  if (!sock) throw new Error('WebView devtools socket not found (is this a debug build?)')
  const idx = Object.keys(st.android).indexOf(serial)
  const cdpPort = PORTS.cdpAndroidBase + (idx >= 0 ? idx : Object.keys(st.android).length)
  adb(serial, 'forward', `tcp:${cdpPort}`, `localabstract:${sock.slice(1)}`)
  st.android[serial] = { avd, cdpPort, size: opts.size ?? null, density: opts.density ?? null, label: opts.label ?? avd }
  save(st)
  const pEnd = Date.now() + 20000
  while (Date.now() < pEnd && !(await findTarget(cdpPort, '').catch(() => null))) await sleep(500)
  const c = await Cdp.connect(cdpPort, '')
  // The emulator reaches the host at 10.0.2.2; put that first in the pairing link's host list.
  log(`${serial}:`, await pairPhone(c, withEmulatorHost(await freshPairLink())))
  c.close()
  log(`android:${serial} ready (CDP :${cdpPort})`)
}

/** cloth://pair?d=<base64url JSON {h:[hosts]}> — prepends the emulator's host alias. */
function withEmulatorHost(link) {
  const u = new URL(link)
  const d = u.searchParams.get('d')
  const json = JSON.parse(Buffer.from(d, 'base64url').toString('utf8'))
  json.h = ['10.0.2.2', ...json.h.filter((h) => h !== '10.0.2.2')]
  u.searchParams.set('d', Buffer.from(JSON.stringify(json)).toString('base64url'))
  return u.toString()
}

async function down() {
  const st = load()
  if (!st) return log('nothing to tear down')
  for (const [serial, a] of Object.entries(st.android ?? {})) {
    try { adb(serial, 'forward', '--remove', `tcp:${a.cdpPort}`) } catch {}
    try { adb(serial, 'shell', 'wm', 'size', 'reset'); adb(serial, 'shell', 'wm', 'density', 'reset') } catch {}
  }
  for (const [name, pid] of Object.entries(st.pids)) {
    if (!pid || !alive(pid)) continue
    if (name.startsWith('emulator-') && process.env.KEEP_EMULATORS) continue
    stopTree(pid)
    log(`stopped ${name} (pid ${pid})`)
  }
  save({ ...st, stoppedAt: Date.now(), pids: {} })
  log(`evidence kept in ${join(st.dir, 'evidence')}`)
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
  switch (cmd) {
    case 'up': return up()
    case 'doctor': return doctor()
    case 'down': return down()
    case 'mobile-up': return mobileUp()
    case 'android-up': return androidUp(args[0], { size: flag('size'), density: flag('density'), label: flag('label') })
    case 'pair': { const c = await connect(args[0]); const link = await freshPairLink(); log(args[0] + ':', await pairPhone(c, args[0].startsWith('android:') ? withEmulatorHost(link) : link)); return c.close() }
    case 'shot': { const c = await connect(args[0]); writeFileSync(args[1], await c.screenshot()); c.close(); return log('wrote', args[1]) }
    case 'aria': { const c = await connect(args[0]); console.log(await c.aria()); return c.close() }
    case 'text': { const c = await connect(args[0]); console.log(await c.text(args[1] ?? 'body')); return c.close() }
    case 'eval': { const c = await connect(args[0]); console.log(JSON.stringify(await c.eval(args[1]), null, 2)); return c.close() }
    case 'click': { const c = await connect(args[0]); console.log(await c.click(args[1], args[2])); return c.close() }
    case 'fill': { const c = await connect(args[0]); await c.fill(args[1], args[2], args[3]); return c.close() }
    case 'nav': { const c = await connect(args[0]); await c.click('button', args[1], { exact: true, within: 'nav' }); return c.close() }
    default:
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 14).join('\n'))
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error('[control-cloth] ERROR', e.message); process.exit(1) })
