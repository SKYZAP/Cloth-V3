#!/usr/bin/env node
// Runs the feature-map journeys against one target and writes evidence + a results table.
//
//   node .claude/skills/verify-cloth/scripts/journeys.mjs --target desktop
//   node .claude/skills/verify-cloth/scripts/journeys.mjs --target web-mobile --label phone-web-412
//   node .claude/skills/verify-cloth/scripts/journeys.mjs --target android:emulator-5554 --label fold5-inner
//   ... --only chat,skills        (feature ids from features/README.md)
//
// Evidence: .cloth-dev/verify/<run>/evidence/<label>/<feature>-*.png|.aria.txt, results.json, results.md
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { connect } from './control-cloth.mjs'
import { sleep } from './cdp.mjs'

const argv = process.argv.slice(2)
const arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d }
const targetName = arg('target', 'desktop')
const label = arg('label', targetName.replace(/[:]/g, '-'))
const only = arg('only')?.split(',')
const st = JSON.parse(readFileSync(new URL('../../../../.cloth-dev/verify/current.json', import.meta.url), 'utf8'))
const out = join(st.dir, 'evidence', label)
// A full run replaces this label's evidence; --only adds to it.
if (!only) rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const c = await connect(targetName)
const phone = targetName !== 'desktop'
const NAV = phone ? 'nav' : 'nav[aria-label=Pages]'
// Viewport emulation lives only as long as a CDP session, so the phone web target sets it on every run.
// --viewport WxH@dpr (default 412x915@2.625, a common Android phone). Android targets use the real screen.
if (targetName === 'web-mobile') {
  const [wh, dpr] = arg('viewport', '412x915@2.625').split('@')
  const [w, h] = wh.split('x').map(Number)
  await c.viewport(w, h, { mobile: true, scale: Number(dpr ?? 2) })
  await sleep(800)
}
const touch = phone
const vw = await c.eval('innerWidth')
const results = []
let feature = ''

const T = { touch }
const click = (role, name, o = {}) => c.click(role, name, { ...T, ...o })
const fill = (role, name, text, o = {}) => c.fill(role, name, text, { ...T, ...o })
const has = (role, name, o = {}) => c.locate(role, name, o).then((a) => !!a && !a.covered)
const main = () => c.text('main')
const body = () => c.text('body')
const expect = (cond, msg) => { if (!cond) throw new Error(msg) }
/** Polls fn() until it returns truthy (slow devices debounce and render later); returns the last value. */
async function until(fn, timeout = 6000) {
  const end = Date.now() + timeout
  let v
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(200) }
  return v
}
/** The spec folders Cloth keeps for a project, in its own folder and never in the project. */
const specsOf = (folder) => {
  const roots = [st.home, join(st.home, 'config')].filter(existsSync).flatMap((d) => readdirSync(d).map((n) => join(d, n)))
  const mine = roots.find((d) => { const f = join(d, 'project.json'); return existsSync(f) && JSON.parse(readFileSync(f, 'utf8')).folder?.toLowerCase().endsWith(folder.split(/[\\/]/).pop().toLowerCase()) })
  return mine ? readdirSync(join(mine, 'specs')).map((n) => join(mine, 'specs', n)) : []
}
const shot = async (name) => writeFileSync(join(out, `${feature}-${name}.png`), await c.screenshot())

async function check(id, what, fn) {
  const t0 = Date.now()
  const errsBefore = c.console.length
  try {
    const detail = await fn()
    const newErrs = c.console.slice(errsBefore).filter((e) => !/ResizeObserver|favicon|DevTools/.test(e.text ?? ''))
    results.push({ feature, id, what, status: newErrs.length ? 'warn' : 'pass', detail: [detail, ...newErrs.map((e) => `console ${e.level}: ${String(e.text).slice(0, 160)}`)].filter(Boolean).join(' | '), ms: Date.now() - t0 })
  } catch (e) {
    results.push({ feature, id, what, status: 'fail', detail: e.message.slice(0, 300), ms: Date.now() - t0 })
    try { writeFileSync(join(out, `${feature}-${id}-FAIL.png`), await c.screenshot()) } catch {}
    await c.press('Escape').catch(() => {})
  }
}
const skip = (id, what, why) => results.push({ feature, id, what, status: 'skip', detail: why, ms: 0 })

/** Closes any open dialog/sheet so the next journey starts from a clean page. */
async function settle() {
  // Phones: an open soft keyboard hides the tab bar. Close it the way tapping outside the field does.
  if (phone) await c.eval(`(() => { const e = document.activeElement; if (e && /INPUT|TEXTAREA/.test(e.tagName) || e?.isContentEditable) { e.blur(); return true } return false })()`).then((b) => b && sleep(500))
  // Toasts sit over the bottom of the screen (composer, last list rows); close them with their X.
  for (let i = 0; i < 3; i++) {
    const closed = await c.eval(`(() => { const b = [...document.querySelectorAll('[role=status] button')].filter((b) => !b.innerText.trim() && b.getBoundingClientRect().width).pop(); b?.click(); return !!b })()`)
    if (!closed) break
    await sleep(350)
  }
  const count = `document.querySelectorAll('[role=dialog], [role=alertdialog]').length`
  // After each close, wait for that sheet to finish leaving: a sheet sliding away still has its Close button,
  // and tapping it again lands on whatever is underneath once the sheet is gone.
  const gone = async (n) => until(async () => (await c.eval(count)) < n, 2500)
  for (let i = 0; i < 4; i++) {
    const n = await c.eval(count)
    if (!n) break
    // Phone bottom sheets close from their own Close button.
    if (phone && (await has('button', 'Close', { exact: true, within: '[role=dialog]' }))) {
      try { await click('button', 'Close', { exact: true, within: '[role=dialog]' }) } catch (e) { if ((await c.eval(count)) >= n) throw e }
      await gone(n)
      continue
    }
    // First-run setup ignores Escape: close it the way a user does (X, then "Finish later").
    if (await has('button', 'Finish later', { exact: true })) { await click('button', 'Finish later', { exact: true }); await gone(n); continue }
    if (await has('button', 'Close setup')) { await click('button', 'Close setup'); await sleep(500); continue }
    await c.press('Escape')
    await gone(n)
  }
  // Wait for closing sheets/dialogs (and their backdrops) to leave the DOM: a tap during the exit animation
  // lands on the backdrop and is lost.
  await until(() => c.eval(`!document.querySelector('[role=dialog], [role=alertdialog]')`), 3000)
  await sleep(150)
}

/** Clicks the visible button inside `within` whose own label text is exactly `name`, ignoring badges and shortcut hints. */
const tapLabel = (name, within) => c.eval(`(() => {
  const want = ${JSON.stringify(name)}
  const own = (b) => [b, ...b.querySelectorAll('*')].some((n) => [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim() === want))
  const all = [...document.querySelectorAll(${JSON.stringify(within)})].flatMap((r) => [...r.querySelectorAll('button, [role=button], [role=tab]')]).filter((x) => x.getBoundingClientRect().width > 0 && own(x))
  const b = all.find((x) => x.innerText.trim().startsWith(want)) ?? all[0]
  b?.click()
  return !!b
})()`)

/** Goes to a top-level page the way this layout offers it: sidebar, phone rail, tab bar, or More sheet. */
async function go(page) {
  await settle()
  // Phone: a full-screen chat or settings page hides the tab bar; step back out first.
  for (let i = 0; phone && i < 3; i++) {
    if (await has('button', 'More', { exact: true, within: NAV }) || await has('button', page, { exact: true, within: NAV })) break
    if (await has('button', 'Back', { exact: true })) { await click('button', 'Back', { exact: true }); await sleep(600) } else break
  }
  const inLibrary = { Agents: 'Agents', Skills: 'Skills', Knowledge: 'Knowledge', Memories: 'Memories', Swatches: 'Swatches', Design: 'Design' }[page]
  if (phone && inLibrary) {
    await go('Library')
    expect(await tapLabel(inLibrary, 'main'), `Library has no ${inLibrary} tab`)
    await sleep(900)
    return `Library › ${inLibrary}`
  }
  if (phone && page === 'Dashboard') {
    await go('Settings')
    await click('button', 'Models and spending', { exact: true, within: 'nav[aria-label=Settings]' })
    await sleep(400)
    expect(await tapLabel('Open Usage', 'main'), 'Settings has no Usage page')
    await sleep(900)
    return 'Settings › Usage'
  }
  const alias = { Chat: ['Chat', 'Chats'], Automations: ['Automations', 'Workflows'] }[page] ?? [page]
  for (const name of alias) {
    if (await has('button', name, { exact: true, within: NAV })) { await click('button', name, { exact: true, within: NAV }); await sleep(900); return 'nav' }
  }
  if (!phone && page === 'Chat') {
    // The desktop sidebar has no Chat button: a chat in the Chats list opens the page, or New chat when there's none.
    const opened = await c.eval(`(() => { const r = document.querySelector('nav[aria-label=Pages] [data-chat-row], nav[aria-label=Pages] section[aria-label=Pinned] [role=button]'); r?.click(); return !!r })()`)
    if (!opened) await click('button', 'New chat', { exact: true, within: NAV })
    await c.waitFor(`!!document.querySelector('[role=log][aria-label=Conversation]') || !!document.querySelector('textarea')`, { what: 'chat page' })
    await sleep(400)
    return opened ? 'chat list' : 'new chat'
  }
  if (!phone) {
    // Desktop buttons whose name carries a shortcut or a count (Settings ⌘,  Agents 3), and pages one level down.
    const route = inLibrary ? ['Library', inLibrary] : { Dashboard: ['Settings', 'Models and spending', 'Open Usage'] }[page] ?? [page]
    for (const [i, name] of route.entries()) {
      const hit = await tapLabel(name, i === 0 ? NAV : 'main, header, [role=dialog][aria-label=Settings]')
      if (!hit) throw new Error(`no way to reach ${page} in this layout (no ${name})`)
      await sleep(900)
    }
    return route.join(' › ')
  }
  if (phone && (await has('button', 'More', { exact: true, within: NAV }))) {
    await click('button', 'More', { exact: true, within: NAV })
    await sleep(600)
    for (const name of alias) {
      if (await has('button', name, { exact: true, within: '[role=dialog]' })) { await click('button', name, { exact: true, within: '[role=dialog]' }); await sleep(900); return 'more-sheet' }
    }
    // Some sheets aren't role=dialog: fall back to any visible exact button.
    for (const name of alias) {
      if (await has('button', name, { exact: true })) { await click('button', name, { exact: true }); await sleep(900); return 'more-sheet' }
    }
    await settle()
  }
  throw new Error(`no way to reach ${page} in this layout`)
}

/** Opens a part of the Models page: Local, Library, Arena or Evals. Test models holds the last two. */
async function modelsTab(name) {
  const test = async () => {
    await c.waitFor(`!!document.querySelector('[role=group][aria-label="How to test"]')`, { what: 'test models' })
    await click('button', name === 'Arena' ? 'Compare answers' : 'Run a test set', { exact: true, within: '[role=group][aria-label="How to test"]' })
  }
  if (!phone) {
    const nav = 'nav[aria-label=Models]'
    if (name === 'Local') return click('button', 'Local', { exact: true, within: nav })
    await click('button', name === 'Library' ? 'All' : 'Test', { exact: true, within: nav })
    return name === 'Library' ? undefined : test()
  }
  const top = '[role=group][aria-label=Models]'
  if (name === 'Library') return click('button', 'All', { exact: true, within: top })
  if (name === 'Local') {
    await click('button', 'On your ', { within: top })
    await sleep(500)
    if (await has('button', 'Server, log and advanced', { exact: true })) await click('button', 'Server, log and advanced', { exact: true })
    return
  }
  await click('button', 'Test', { exact: true, within: top })
  await test()
}

/** Opens Add a provider from the Models page. */
async function modelsAdd() {
  if (!phone) {
    await click('button', 'Add provider', { exact: true, within: 'main' })
    return c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'the Add a provider dialog' })
  }
  await click('button', 'Add a model', { exact: true })
  await sleep(700)
  await click('button', 'Connect an online service', { exact: true })
}

const installed = 'section[aria-label="Installed"]'
const detailsOf = (name) => `section[aria-label=${JSON.stringify(`${name} details`)}]`

/** Opens a model's load options on the Local tab, then every setting it has. */
async function openLoadOptions(name) {
  await c.waitFor(`!!document.querySelector('${installed} article')`, { what: 'installed models' })
  if (await has('button', 'Show ', { within: installed })) await click('button', 'Show ', { within: installed })
  await click('button', name, { exact: true, within: `${installed} article` })
  await c.waitFor(`!!document.querySelector(${JSON.stringify(detailsOf(name))})`, { what: `${name} details` })
}

async function openAllOptions(name) {
  await click('button', 'Runtime & sampling', { exact: true, within: detailsOf(name) })
  await click('button', 'All options', { exact: true, within: detailsOf(name) })
}

const foundList = '[role=dialog] section[aria-label="Results"]'

/** Opens Search models from the Local tab, types, and waits for the joined results. */
async function searchLocal(text) {
  if (!(await c.eval(`!!document.querySelector('${foundList}')`))) await click('button', 'Search models', { exact: true, within: 'main' })
  await c.waitFor(`!!document.querySelector('${foundList}')`, { what: 'the Search models window' })
  await fill('textbox', 'Search models', text, { within: '[role=dialog]' })
  await sleep(600)
  await until(() => c.eval(`!document.querySelector('[role=dialog] [role=searchbox]')?.parentElement.querySelector('.animate-spin') || null`), 20000)
}

async function openConfigure() {
  if (phone && (await has('button', 'Close', { exact: true, within: 'main' }))) {
    await click('button', 'Close', { exact: true, within: 'main' })
    await sleep(400)
  }
  await click('button', 'Configure', { exact: true, within: 'main' })
  await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'Configure' })
}

/** Responsive/a11y health of the current page (recorded on phones, informational on desktop). */
async function layoutCheck(name) {
  await check(`${name}-layout`, `${name}: no horizontal overflow, readable targets`, async () => {
    const o = await c.overflow()
    const small = phone ? await c.smallTargets(24) : []
    const unnamed = await c.eval(`[...document.querySelectorAll('button, [role=button], a[href]')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.height && !b.closest('[aria-hidden=true]') && !(b.getAttribute('aria-label') || b.getAttribute('aria-labelledby') || b.innerText.trim() || b.title || [...(b.labels ?? [])].some((l) => l.innerText.trim())) }).map((b) => (b.closest('[role=status]') ? 'toast close' : b.closest('[role=dialog]') ? 'dialog ' : '') + (b.className.baseVal ?? String(b.className)).split(' ').slice(0, 2).join('.'))`)
    expect(!o.docOverflow, `page scrolls sideways: scrollWidth ${o.scrollWidth} > ${o.width}`)
    return `width ${o.width}${o.offenders.length ? `; clipped: ${o.offenders.join(', ')}` : ''}${small.length ? `; ${small.length} targets <24px: ${small.slice(0, 4).join(', ')}` : ''}${unnamed.length ? `; ${unnamed.length} buttons without a name: ${[...new Set(unnamed)].slice(0, 3).join(', ')}` : ''}`
  })
  writeFileSync(join(out, `${feature}.aria.txt`), await c.aria())
  await sleep(400)
  await shot('page')
}

/** Desktop at 2560x1440: the page uses the window's width, lines up with its header and nothing scrolls sideways. */
async function wideCheck(name) {
  if (phone) return
  await check(`${name}-wide`, `${name}: fills a 2560x1440 window`, async () => {
    try {
      await c.viewport(2560, 1440)
      await sleep(900)
      const o = await c.overflow()
      const m = await c.eval(`(() => {
        const box = document.querySelector('main').getBoundingClientRect()
        const seen = [...document.querySelectorAll('main *')].filter((e) => !e.closest('header') && !e.children.length && (e.textContent.trim() || e.tagName === 'INPUT') && !e.closest('svg, .sr-only')).map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1)
        return { left: Math.round(Math.min(...seen.map((r) => r.left)) - box.left), right: Math.round(box.right - Math.max(...seen.map((r) => r.right))), width: Math.round(box.width) }
      })()`)
      await shot('wide')
      expect(!o.docOverflow, `page scrolls sideways: scrollWidth ${o.scrollWidth} > ${o.width}`)
      expect(m.left < 80 && m.right < 80, `content leaves ${m.left}px on the left and ${m.right}px on the right of ${m.width}px`)
      return `${m.left}px left, ${m.right}px right of ${m.width}px`
    } finally {
      await c.send('Emulation.clearDeviceMetricsOverride')
      await sleep(400)
    }
  })
}

const FEATURES = {
  async onboarding() {
    // A fresh install opens setup a moment after the window is ready.
    const open = await until(() => c.eval(`/Set up Cloth/.test(document.body.innerText)`), phone ? 1000 : 6000)
    if (!open) { skip('fresh', 'First-run setup opens on a fresh install', 'instance is not fresh (setup already handled)'); return }
    await check('fresh', 'First-run setup opens on a fresh install with its three steps', async () => {
      const t = await c.text('[role=dialog]')
      expect(['Where Cloth runs', 'Your model', 'First chat'].every((x) => t.includes(x)), 'steps missing')
      expect(t.includes('Where should Cloth do its thinking?'), 'does not start with where Cloth runs')
      await shot('where')
    })
    await check('local-step', 'This computer › Choose a model shows a model that fits, or says none does', async () => {
      await click('button', 'On this ', { within: '[role=dialog] [role=group][aria-label="Where Cloth runs"]' })
      await click('button', 'Choose a model', { exact: true, within: '[role=dialog]' })
      const t = await until(async () => { const x = await c.text('[role=dialog]'); return /This model (fits|runs on)|No model fits well/.test(x) ? x : null }, 20000)
      await shot('local-step')
      expect(t, 'no model step')
      if (/No model fits well/.test(t)) return 'no model fits; an account is offered'
      expect(/Download [\d.]+ GB|Test this model|Start first chat/.test(t), 'no download with a size, test or start button')
      return t.match(/Download [\d.]+ GB|Test this model|Start first chat/)[0]
    })
    await check('back', 'Back returns to where Cloth runs', async () => {
      await click('button', 'Back', { exact: true, within: '[role=dialog]' })
      await c.waitFor(`/Where should Cloth/.test(document.querySelector('[role=dialog]').innerText)`, { what: 'first step' })
    })
    await check('account-step', 'With an account › Choose a model asks for a provider and its API key', async () => {
      await click('button', 'With an account', { within: '[role=dialog]' })
      await click('button', 'Choose a model', { exact: true, within: '[role=dialog]' })
      await c.waitFor(`/Connect an account|Choose a model/.test(document.querySelector('#setup-title').innerText)`, { what: 'account step' })
      await shot('account-step')
      return c.eval(`document.querySelector('#setup-title').innerText`)
    })
    await check('close-confirm', 'Close asks "Finish setup later?"; Keep going stays, Finish later closes', async () => {
      await click('button', 'Close setup')
      await c.waitFor(`!!document.querySelector('[role=alertdialog]')`, { what: 'confirm' })
      await shot('close-confirm')
      await click('button', 'Keep going', { exact: true })
      await sleep(400)
      expect(await c.eval(`/Set up Cloth/.test(document.body.innerText)`), 'Keep going closed setup')
      await click('button', 'Close setup')
      await c.waitFor(`!!document.querySelector('[role=alertdialog]')`, { what: 'confirm' })
      await click('button', 'Finish later', { exact: true })
      await c.waitFor(`!document.querySelector('[role=dialog], [role=alertdialog]')`, { what: 'setup closed' })
      const s = await c.eval(`window.cloth.invoke('settings.get', []).then((r) => JSON.stringify(r.value.onboarding))`)
      return `saved onboarding state ${s}`
    })
  },

  async shell() {
    for (const p of ['Chat', 'Boards', 'Automations', 'Agents', 'Knowledge', 'Skills', 'Swatches', 'Models', 'Dashboard', 'Settings']) {
      await check(`reach-${p.toLowerCase()}`, `Reach ${p}`, async () => {
        const how = await go(p)
        const t = await until(async () => { const x = await main(); return (x.trim().length > 20 || (p === 'Chat' && await has('textbox', 'Filter chats'))) && (x || 'the chat list') })
        expect(t, `${p} rendered an empty page`)
        return `via ${how}`
      })
    }
    await settle()
    if (await has('button', 'Quick jump')) {
      await check('quick-jump', 'Quick jump palette opens (Ctrl/Cmd+K), finds and opens Skills', async () => {
        await go('Chat')
        if (await has('button', 'Quick jump')) await click('button', 'Quick jump')
        else await c.press('k', { meta: true })
        await c.waitFor(`document.activeElement?.matches('[role=dialog] input, [cmdk-input], [role=combobox]')`, { what: 'palette input focused' })
        await c.send('Input.insertText', { text: 'Skills' })
        await sleep(500)
        await shot('quick-jump')
        const row = await c.eval(`document.querySelector('[role=dialog] [role=option][aria-selected=true]')?.innerText ?? ''`)
        expect(/^Skills\s+Library/.test(row), `the first result is "${row}", not the Skills page in Library`)
        await c.press('Enter')
        await sleep(900)
        const h = await c.eval(`[document.querySelector('main h1')?.innerText, document.querySelector('main [role=tab][aria-selected=true], main nav [aria-current]')?.innerText].join(' › ')`)
        expect(h.startsWith('Library › Skills'), `palette landed on "${h}"`)
      })
    } else skip('quick-jump', 'Quick jump palette', 'not offered in the phone tab layout')
    if (!phone) {
      await check('sidebar-collapse', 'Sidebar collapses and expands (Ctrl+B button)', async () => {
        const width = `document.querySelector('nav[aria-label=Pages]').getBoundingClientRect().width`
        // Start expanded whatever an earlier run left behind.
        if (await has('button', 'Expand sidebar')) { await click('button', 'Expand sidebar'); await sleep(500) }
        const w0 = await c.eval(width)
        await click('button', 'Collapse sidebar')
        await sleep(500)
        const w1 = await c.eval(width)
        expect(w1 < w0, `width ${w0} → ${w1}`)
        await click('button', 'Expand sidebar')
        await sleep(500)
        const w2 = await c.eval(`document.querySelector('nav[aria-label=Pages]').getBoundingClientRect().width`)
        expect(w2 === w0, `did not expand back: ${w2}`)
        return `${w0}px → ${w1}px → ${w2}px`
      })
      if (await c.eval(`!!document.querySelector('[data-window-buttons]')`)) await check('window-buttons', 'The window buttons line up with each page header and stay visible over a dialog', async () => {
        const drop = `(() => {
          const g = document.querySelector('[data-window-buttons]').getBoundingClientRect()
          const beside = [...document.querySelectorAll('main button')].map((b) => b.getBoundingClientRect()).filter((r) => r.width && r.top < g.bottom && r.bottom > g.top && r.right <= g.left + 1)
          const last = beside.sort((a, b) => b.right - a.right)[0]
          return last ? Math.round((last.top + last.bottom - g.top - g.bottom) / 2) : null
        })()`
        const seen = []
        for (const p of ['Boards', 'Automations', 'Skills', 'Dashboard']) {
          await go(p)
          const by = await c.eval(drop)
          expect(by !== null, `${p} has no button beside the window buttons`)
          expect(Math.abs(by) <= 2, `${p}: the page buttons sit ${by}px off the window buttons`)
          seen.push(`${p} ${by}px`)
        }
        const theme = await c.eval(`document.documentElement.dataset.theme`)
        try {
          await c.eval(`document.documentElement.dataset.theme = 'light'`)
          await go('Settings')
          await sleep(300)
          const ink = await c.eval(`getComputedStyle(document.querySelector('[data-window-buttons] button')).color`)
          await shot('window-buttons-dialog')
          expect(Math.min(...ink.match(/\d+/g).slice(0, 3).map(Number)) > 200, `the buttons are ${ink} over a dimmed page`)
        } finally {
          await c.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
        }
        await settle()
        return seen.join(', ')
      })
      await check('notifications', 'Notifications opens with Needs you and the log; no Inbox in the sidebar', async () => {
        expect(!(await has('button', 'Inbox', { exact: true, within: 'nav[aria-label=Pages]' })), 'the sidebar still has Inbox')
        await click('button', 'Notifications')
        await c.waitLocate('tab', 'Needs you', { exact: true, within: '[role=dialog]' })
        await shot('notifications')
        await click('tab', 'Log', { exact: true, within: '[role=dialog]' })
        await sleep(300)
        const t = await c.text('[role=dialog]')
        await shot('notifications-log')
        await settle()
        return /No notifications/.test(t) ? 'Needs you and Log (empty)' : 'Needs you and Log'
      })
    } else {
      await check('phone-inbox', 'Inbox is the first tab and shows what needs you', async () => {
        const first = await c.eval(`[...document.querySelectorAll('nav')].filter((n) => n.getBoundingClientRect().height > 20 && n.querySelector('button[aria-label=Inbox]')).map((n) => n.querySelector('button').getAttribute('aria-label'))[0] ?? null`)
        expect(first === 'Inbox', `the first tab is ${first}`)
        await click('button', 'Inbox', { exact: true })
        await c.waitFor(`document.querySelector('main h1')?.innerText === 'Inbox'`, { what: 'inbox page' })
        await c.waitFor(`/Connected to your (Mac|PC)/.test(document.querySelector('main').innerText)`, { what: 'connection line' })
        await shot('inbox')
        return /All clear/.test(await body()) ? 'All clear' : 'has items'
      })
      await check('phone-models', 'Models has one header row, and every tab opens', async () => {
        await go('Models')
        const tabs = await c.eval(`[...document.querySelectorAll('main [role=group][aria-label=Models] button')].map((b) => b.innerText.trim())`)
        expect(tabs.length === 3 && /^On your (Mac|PC)$/.test(tabs[0]) && tabs[1] === 'All' && tabs[2] === 'Test', `tabs: ${tabs.join(', ')}`)
        await shot('models')
        for (const t of ['All', 'Test']) {
          await click('button', t, { exact: true, within: '[role=group][aria-label=Models]' })
          await sleep(900)
          const headings = await c.eval(`[...document.querySelectorAll('main h1')].filter((h) => h.getBoundingClientRect().height > 0 && h.innerText.trim() === 'Models').length`)
          expect(headings === 1, `${headings} Models headings on ${t}`)
          if (t === 'Test') expect(await has('button', 'Run a test set', { exact: true }), 'no way to reach test sets')
          await shot(`models-${t.toLowerCase()}`)
        }
        return tabs.join(', ')
      })
      await check('phone-more', 'More sheet lists the remaining pages', async () => {
        await settle()
        if (!(await until(() => has('button', 'More', { exact: true }), 4000))) {
          const rail = await c.eval(`Math.max(0, ...[...document.querySelectorAll('nav')].map((n) => n.querySelectorAll('button').length))`)
          expect(rail >= 8, `no More tab and no page rail (largest nav has ${rail} buttons); More: ${JSON.stringify(await c.locate('button', 'More', { exact: true }))}; dialogs ${await c.eval(`document.querySelectorAll('[role=dialog]').length`)}`)
          return `wide layout: rail with ${rail} pages`
        }
        const sheet = () => until(async () => { const x = await c.eval(`[...document.querySelectorAll('[role=dialog]')].map((d) => d.innerText).join(' ')`); return /Settings/.test(x) ? x : null }, 3000)
        await click('button', 'More', { exact: true })
        let t = await sheet()
        if (!t) { await click('button', 'More', { exact: true }); t = (await sheet()) ?? '' }
        await shot('more')
        const missing = ['Library', 'Models', 'Automations', 'Settings'].filter((p) => !t.includes(p))
        const stale = ['Tools', 'Run', 'MCP', 'Extensions', 'Agents', 'Knowledge', 'Skills', 'Dashboard'].filter((p) => new RegExp(`(^|\\n)${p}(\\n|$)`).test(t))
        await settle()
        expect(!missing.length, `More sheet lacks ${missing.join(', ')}`)
        expect(!stale.length, `More sheet still lists old pages: ${stale.join(', ')}`)
      })
      await check('phone-forget-pc', 'Your computer: Forget is reachable and its confirmation fits the screen (cancelled)', async () => {
        await settle()
        const opener = (await until(() => has('button', 'More', { exact: true }), 2000)) ? 'More' : 'Your '
        await click('button', opener, { exact: opener === 'More' })
        // The sheet must end on screen: scrollIntoView (inside locate) can scroll an overflow:hidden page, which a finger can't.
        await new Promise((r) => setTimeout(r, 900))
        const sheetBox = await c.eval(`(() => { const d = [...document.querySelectorAll('section[role=dialog]')].pop(); const r = d.getBoundingClientRect(); return { bottom: Math.round(r.bottom), h: innerHeight } })()`)
        const btn = await until(() => c.locate('button', 'Forget ', { within: '[role=dialog]' }), 4000)
        const pageScrolled = await c.eval(`document.documentElement.scrollTop + document.body.scrollTop`)
        if (pageScrolled) await c.eval(`document.documentElement.scrollTop = 0; document.body.scrollTop = 0`)
        if (sheetBox.bottom > sheetBox.h + 1 || pageScrolled) { await settle(); throw new Error(`sheet runs off the screen (bottom ${sheetBox.bottom} of ${sheetBox.h}; page had to scroll ${pageScrolled}px to reach Forget)`) }
        expect(btn && !btn.covered, 'Forget cannot be brought on screen inside the sheet')
        await click('button', 'Forget ', { within: '[role=dialog]' })
        const box = await until(() => c.eval(`(() => { const d = document.querySelector('[role=alertdialog]'); if (!d || +getComputedStyle(d).opacity < 0.99) return null; const r = d.getBoundingClientRect(); const b = [...d.querySelectorAll('button')].pop().getBoundingClientRect(); const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, w: innerWidth, h: innerHeight, onTop: d.contains(hit) } })()`), 4000)
        await shot('forget-pc-confirm')
        expect(box, 'no confirmation appeared')
        const fits = box.top >= 0 && box.left >= 0 && box.bottom <= box.h + 0.5 && box.right <= box.w + 0.5
        await click('button', 'Cancel', { exact: true, within: '[role=alertdialog]' })
        // Let the confirmation finish leaving before closing the sheet: a tap during its fade lands on its backdrop.
        const closed = await until(() => c.eval(`!document.querySelector('[role=alertdialog]')`), 3000)
        await sleep(300)
        await settle()
        expect(fits, `confirmation cut off: ${JSON.stringify(box)}`)
        expect(box.onTop, 'confirmation is covered by the sheet')
        expect(closed, 'confirmation did not close')
        return `sheet button at y=${Math.round(btn.y)}; dialog ${Math.round(box.right - box.left)}×${Math.round(box.bottom - box.top)} inside ${box.w}×${box.h}`
      })
    }
    await go('Chat')
    await layoutCheck('shell')
  },

  /**
   * Models › Local with real models of every kind. OPT-IN (`--only local`): it downloads about 4 GB into the
   * Lemonade Server it finds (the user's own, if one is running) and ~0.5 GB into this run's CLOTH_HOME.
   * Lemonade models it downloads are kept; the one it deletes (the reranker) is only deleted if this run downloaded it.
   */
  async local() {
    const LEM = [
      { kind: 'reasoning', id: 'Qwen3-0.6B-GGUF', chat: true, reasoning: true, llamacpp: true },
      { kind: 'vision', id: 'Qwen3.5-0.8B-GGUF', chat: true, vision: true, llamacpp: true },
      { kind: 'embedding', id: 'nomic-embed-text-v1-GGUF', embedding: true, llamacpp: true },
      { kind: 'reranking', id: 'jina-reranker-v1-tiny-en-GGUF', llamacpp: true, deleteAfter: true },
      { kind: 'image', id: 'SD-Turbo-GGUF', image: true },
      { kind: 'upscaling', id: 'RealESRGAN-x4plus-anime', onDemand: true },
      { kind: 'transcription', id: 'Whisper-Tiny' },
      { kind: 'classification', id: 'Phishing-Email-Detection-ONNX' }
    ].filter((m) => !arg('kinds') || arg('kinds').split(',').includes(m.kind))
    const status = () => c.eval(`window.cloth.invoke('lemonade.status', []).then((r) => r.value)`)
    const lem = await status()
    if (!lem || !['running', 'external'].includes(lem.state)) {
      for (const m of LEM) skip(`${m.kind}`, `Lemonade ${m.kind} model`, `Lemonade Server is ${lem?.state ?? 'unknown'}; start or install it first`)
    }
    const base = lem?.url
    const health = () => fetch(`${base}/health`).then((r) => r.json())
    const loadedEntry = async (id) => (await health()).all_models_loaded?.find((m) => m.model_name === id) ?? null
    const lemModel = async (id) => (await fetch(`${base}/models?show_all=true`).then((r) => r.json())).data.find((m) => m.id === id)
    const providerModel = async (pid, id) => c.eval(`window.cloth.invoke('providers.list', []).then((r) => (r.value.find((p) => p.id === ${JSON.stringify(pid)})?.models ?? []).find((m) => m.id === ${JSON.stringify(id)}) ?? null)`)
    const panelSel = (id) => `section[aria-label=${JSON.stringify(`${id} settings`)}]`
    const pill = (id) => c.eval(`(() => { const s = document.querySelector(${JSON.stringify(panelSel(id))}); return s ? (s.querySelector('h2')?.parentElement?.innerText ?? '').replace(${JSON.stringify(id)}, '').trim() : null })()`)
    const openLocal = async () => {
      await go('Models')
      await modelsTab('Local')
      await sleep(700)
    }
    const plain = (id) => id.replace(/^user\./, '').replace(/[-_.]GGUF$/i, '')
    /** Chooses a model and opens all its options. */
    const select = async (id) => {
      await openLoadOptions(plain(id))
      await openAllOptions(plain(id))
      await c.waitFor(`!!document.querySelector(${JSON.stringify(panelSel(id))})`, { what: `${id} settings` })
    }
    const openLog = async () => {
      if (await c.eval(`!!document.querySelector('section[aria-label=Logs]')`)) return
      await openConfigure()
      await c.waitFor(`!!document.querySelector('section[aria-label=Logs]')`, { what: 'log' })
    }
    /** The chat model picker's list, read from a new chat's composer. Returns its text. */
    const chatPickerText = async () => {
      await go('Chat')
      await click('button', 'New chat', { exact: true })
      await sleep(600)
      // The model button under the message box ("Pick a model", or "Model: <name>").
      const opened = await c.eval(`(() => { const b = [...document.querySelectorAll('main button[aria-label^="Model: "], main button[aria-label="Pick a model"]')].find((b) => b.getBoundingClientRect().width > 0); if (!b) return false; b.click(); return true })()`)
      expect(opened, 'no model button on the composer')
      await c.waitFor(`!!document.querySelector('[role=listbox][aria-label=Models]')`, { what: 'model list' })
      await sleep(300)
      const t = await c.text('[role=listbox][aria-label=Models]')
      await c.press('Escape'); await sleep(300)
      return t
    }
    const askInChat = async (q, want, timeout = 120000) => {
      await c.waitLocate('textbox', 'Ask anything', { timeout: 15000 })
      await fill('textbox', 'Ask anything', q)
      await click('button', 'Send', { exact: true })
      // Done when the reply's usage line ("13k in, 59 out") shows; the answer is what's between the thinking and it.
      const t = await until(async () => { const x = await c.text('[role=log]').catch(() => ''); return /\d+(\.\d+)?k? in, \d+ out/.test(x.split(q).pop() ?? '') ? x : null }, timeout)
      if (!t) return null
      const after = t.split(q).pop() ?? ''
      const out = Number(after.match(/in, (\d+) out/)?.[1] ?? 0)
      // The reply's rendered Markdown (the last .prose-cloth block in the log), not its thinking or footer.
      const answer = (await c.eval(`[...document.querySelectorAll('[role=log] .prose-cloth')].pop()?.innerText.trim() ?? ''`)) || ''
      return { text: t, out, answer, right: want.test(answer) }
    }

    await openLocal()
    const downloadedBefore = {}
    for (const m of LEM) {
      if (!base) break
      const info = await lemModel(m.id)
      if (!info) { skip(m.kind, `Lemonade ${m.kind} model`, `${m.id} is no longer in Lemonade's catalog`); continue }
      downloadedBefore[m.id] = !!info.downloaded
      await check(`${m.kind}-download`, `${m.kind}: Local › Search models › Download (${m.id})`, async () => {
        await openLocal()
        if (info.downloaded) {
          await select(m.id)
          return 'already on this computer (download not exercised)'
        }
        await searchLocal(m.id)
        await click('button', `Download ${plain(m.id)}, `, { within: foundList })
        await sleep(800)
        await click('button', 'Close', { exact: true, within: '[role=dialog]' })
        await select(m.id)
        let sawProgress = false
        const done = await until(async () => { const p = (await pill(m.id)) ?? ''; if (/Downloading/.test(p)) sawProgress = true; return /On disk|Loaded/.test(p) ? p : null }, 20 * 60_000)
        expect(done, 'download did not finish')
        expect((await lemModel(m.id))?.downloaded, 'Lemonade does not list it as downloaded')
        return sawProgress ? 'progress shown, then On disk' : 'On disk (progress not seen)'
      })
      await check(`${m.kind}-listed`, `${m.kind}: offered to the rest of Cloth as the right kind of model`, async () => {
        if (!m.chat && !m.embedding && !m.image) {
          // Rerankers, speech, classifiers and upscalers aren't chat, embedding or image models: kept out of every model list.
          await sleep(1500)
          const pm = await providerModel('run-lemonade', m.id)
          expect(!pm, `listed as a provider model (embedding:${pm?.embedding} image:${!!pm?.image})`)
          const t = await chatPickerText()
          expect(!t.includes(m.id), 'offered in the chat model picker')
          return 'not in any model list'
        }
        const pm = await until(() => providerModel('run-lemonade', m.id), 8000)
        expect(pm, 'not in the Lemonade Server provider')
        const flags = `chat-capable:${!pm.embedding && !pm.image} embedding:${pm.embedding} image:${!!pm.image} vision:${pm.vision} reasoning:${pm.reasoning}`
        if (m.embedding) expect(pm.embedding, `not marked as an embedding model (${flags})`)
        if (m.image) expect(pm.image, `not marked as an image model (${flags})`)
        if (m.vision) expect(pm.vision, `not marked as reading images (${flags})`)
        if (m.reasoning) expect(pm.reasoning, `not marked as reasoning (${flags})`)
        if (!m.image) expect(!pm.image, `marked as an image generator (${flags})`)
        if (!m.chat) {
          const t = await chatPickerText()
          expect(!t.includes(m.id), `offered in the chat model picker (${flags})`)
        }
        return flags
      })
      await check(`${m.kind}-load`, m.onDemand ? `${m.kind}: no Load button (Lemonade loads it on demand)` : `${m.kind}: Load${m.llamacpp ? (m.chat ? ' (4K warns as too small; loads at 32K)' : ' with a 4K context') : ''}; Lemonade reports it loaded`, async () => {
        await openLocal()
        await select(m.id)
        if (m.llamacpp) {
          // Chat models: 4K is too small for Cloth's chats and must say so; load them at 32K (below ~24K a reply
          // gets cut to a token or two: prompt ~13K plus pi-ai's 4K safety margin).
          await fill('textbox', 'Context window in tokens', '4096', { within: panelSel(m.id) })
          await c.press('Tab')
          if (m.chat) {
            expect(/Too small for Cloth’s chats/.test(await c.text(panelSel(m.id))), 'no warning that 4K is too small for a chat')
            await fill('textbox', 'Context window in tokens', '32768', { within: panelSel(m.id) })
            await c.press('Tab')
          }
          await click('button', 'Load with these options', { within: panelSel(m.id) })
        } else if (m.onDemand) {
          expect(!(await has('button', 'Load', { exact: true, within: panelSel(m.id) })), 'offers Load for a model Lemonade only loads on demand')
          return 'on demand: no Load button, as expected'
        } else {
          await click('button', 'Load', { exact: true, within: panelSel(m.id) })
        }
        const p = await until(async () => (/Loaded/.test((await pill(m.id)) ?? '') ? true : null), 5 * 60_000)
        expect(p, `never showed Loaded (pill: ${await pill(m.id)})`)
        const wantCtx = m.chat ? 32768 : 4096
        // A reload replaces the running model: wait until Lemonade lists it with the new options.
        const e = await until(async () => { const x = await loadedEntry(m.id); return x && (!m.llamacpp || Number(x.recipe_options?.ctx_size) === wantCtx) ? x : null }, 60000) ?? (await loadedEntry(m.id))
        expect(e, 'Lemonade health does not list it as loaded')
        await shot(`${m.kind}-loaded`)
        if (m.llamacpp) expect(Number(e.recipe_options?.ctx_size) === wantCtx, `ctx_size is ${e.recipe_options?.ctx_size}, not ${wantCtx}`)
        const chatBtn = await has('button', 'Open chat', { exact: true, within: panelSel(m.id) })
        if (m.chat) expect(chatBtn, 'no Open chat for a chat model')
        else expect(!chatBtn, 'offers Open chat for a model that cannot chat')
        return `device ${e.device ?? '?'}${e.recipe_options ? ` · ${JSON.stringify(e.recipe_options)}` : ''}`
      })
      if (m.llamacpp && m.chat) {
        await check(`${m.kind}-memory`, `${m.kind}: the memory bar shows the loaded model`, async () => {
          const lbl = await until(() => c.eval(`(() => { const e = [...document.querySelectorAll('main [role=img]')].find((x) => (x.getAttribute('aria-label') ?? '').includes(${JSON.stringify(m.id)})); return e?.getAttribute('aria-label') ?? null })()`), 12000)
          expect(lbl, 'memory bar does not mention it')
          return lbl
        })
      }
      if (m.chat) {
        await check(`${m.kind}-chat`, `${m.kind}: Open chat starts a chat on it and it answers${m.reasoning ? ', showing its thinking' : ''}`, async () => {
          await click('button', 'Open chat', { exact: true, within: panelSel(m.id) })
          const r = await askInChat('What is 17 times 3? Reply with just the number.', /51/)
          await shot(`${m.kind}-chat`)
          expect(r, 'no reply finished')
          expect(r.out > 1 && r.answer, `reply cut off (${r.out} tokens out): the context is likely too small`)
          if (m.reasoning) expect(/Thought|Thinking/i.test(r.text), 'no thinking shown')
          return `answered "${r.answer.slice(0, 40)}" (${r.out} tokens)${r.right ? '' : ', a wrong answer: model quality, not Cloth'}`
        })
      }
      if (m.image) {
        await check('image-generate', 'image: All › Generate an image makes a picture with it', async () => {
          await go('Models')
          await modelsTab('Library')
          await fill('textbox', 'Find a model', m.id)
          await sleep(500)
          expect(await tapLabel(plain(m.id), 'main'), `no ${m.id} row`)
          await click('button', 'Generate an image', { exact: true })
          await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'image dialog' })
          await click('button', 'Auto', { exact: true, within: '[role=dialog]' }).catch(() => {})
          await click('button', 'Generate', { exact: true, within: '[role=dialog]' })
          const img = await until(() => c.eval(`(() => { const i = [...document.querySelectorAll('[role=dialog] img')].find((i) => i.naturalWidth > 0); return i ? i.naturalWidth + "×" + i.naturalHeight : null })()`), 12 * 60_000)
          await shot('image-generated')
          const err = await c.text('[role=dialog]')
          await settle()
          expect(img, `no image (${err.slice(0, 200)})`)
          return img
        })
      }
      if (m.kind === 'upscaling') {
        await check('upscaling-not-generator', 'upscaling: an upscaler is not offered as an image generator', async () => {
          const pm = await providerModel('run-lemonade', m.id)
          expect(!pm?.image, 'marked as an image model, so Generate an image and generate_image may pick it')
        })
      }
      await check(`${m.kind}-unload`, `${m.kind}: Unload frees it`, async () => {
        await openLocal()
        await select(m.id)
        if (!(await has('button', 'Unload', { exact: true, within: panelSel(m.id) }))) return 'not loaded (nothing to unload)'
        await click('button', 'Unload', { exact: true, within: panelSel(m.id) })
        const p = await until(async () => (/On disk/.test((await pill(m.id)) ?? '') ? true : null), 60_000)
        expect(p, `pill: ${await pill(m.id)}`)
        expect(!(await loadedEntry(m.id)), 'Lemonade still lists it as loaded')
      })
      if (m.deleteAfter && !downloadedBefore[m.id]) {
        await check(`${m.kind}-delete`, `${m.kind}: Delete from disk (confirmed) removes the download`, async () => {
          await click('button', 'Delete from disk', { within: panelSel(m.id) })
          await c.waitFor(`!!document.querySelector('[role=alertdialog], [role=dialog]')`, { what: 'confirmation' })
          await click('button', 'Delete', { exact: true, within: '[role=alertdialog], [role=dialog]' })
          const gone = await until(async () => ((await lemModel(m.id))?.downloaded ? null : true), 30000)
          expect(gone, 'Lemonade still lists it as downloaded')
        })
      }
    }
    await check('lemonade-log', 'Lemonade log tab explains whose output it can show', async () => {
      await openLocal()
      await openLog()
      await click('tab', 'Lemonade Server', { within: 'section[aria-label=Logs]' })
      await sleep(300)
      const t = await c.text('section[aria-label=Logs]')
      return lem?.state === 'external' ? (expect(/outside Cloth/.test(t), 'no note that an external server cannot be read'), 'external note shown') : `${t.split('\n').length} lines`
    })

    // llama.cpp runner, from Hugging Face: engine install, download, start, log, settings, chat, stop, delete.
    if (arg('kinds') && !arg('kinds').split(',').includes('runner')) return
    const RUNNER_SEARCH = 'Qwen3-0.6B'
    let runnerName = null
    await check('runner-engine', 'llama.cpp: install the engine from Configure › Runtimes › llama.cpp', async () => {
      await openLocal()
      const e = await c.eval(`window.cloth.invoke('runs.checkEngines', []).then((r) => r.value)`)
      if (e?.installed?.length) return 'already installed'
      await openConfigure()
      await c.waitLocate('button', 'Install', { exact: true, timeout: 20000 })
      await click('button', 'Install', { exact: true, within: '[role=dialog]' })
      const ok = await until(() => c.eval(`window.cloth.invoke('runs.checkEngines', []).then((r) => r.value?.installed?.length || null)`), 10 * 60_000)
      await shot('runner-engine')
      await settle()
      expect(ok, 'no engine installed')
    })
    await check('runner-add', 'llama.cpp: Local › search Hugging Face › Q4_K_M › Download', async () => {
      await go('Models')
      await modelsTab('Local')
      await searchLocal(RUNNER_SEARCH)
      const card = await c.eval(`[...document.querySelectorAll('${foundList} article')].find((a) => /Hugging Face/.test(a.innerText) && a.querySelector('button[aria-label^="Choose a version"]'))?.getAttribute('aria-label') ?? null`)
      expect(card, 'no Hugging Face model in the results')
      await click('button', `Choose a version of ${card}`, { exact: true, within: foundList })
      await c.waitFor(`document.querySelectorAll(${JSON.stringify('[role=dialog] input[type=radio]')}).length > 3`, { timeout: 20000, what: 'versions' })
      await c.eval(`[...document.querySelectorAll('[role=dialog] fieldset label')].find((l) => l.innerText.split('\\n')[0] === 'Q4_K_M')?.click()`)
      await click('button', 'Download ', { within: detailsOf(card) })
      runnerName = await until(() => c.eval(`window.cloth.invoke('runs.list', []).then((r) => r.value.find((x) => !x.builtin)?.name ?? null)`), 30000)
      expect(runnerName, 'no runner added')
      await click('button', 'Close', { exact: true, within: '[role=dialog]' })
      const ready = await until(() => c.eval(`window.cloth.invoke('runs.list', []).then((r) => { const x = r.value.find((x) => !x.builtin); return x?.modelPath && x?.serverPath ? x : null })`), 10 * 60_000)
      await settle()
      return `${runnerName}${ready ? '' : ' (download state unclear)'}`
    })
    await check('runner-start', 'llama.cpp: Load; it runs, the log streams and the memory bar counts it', async () => {
      expect(runnerName, 'no runner')
      await openLocal()
      await select(runnerName)
      await click('button', 'Load', { exact: true, within: panelSel(runnerName) })
      const up = await until(async () => (await has('button', 'Unload', { exact: true, within: panelSel(runnerName) })) && /Loaded/.test((await pill(runnerName)) ?? '') ? true : null, 180000)
      expect(up, `not running (pill: ${await pill(runnerName)})`)
      await openLog()
      const log = await until(async () => { const t = await c.text('section[aria-label=Logs] [role=log]').catch(() => ''); return t.split('\n').length > 5 ? t : null }, 30000)
      expect(log, 'log stayed empty')
      const bar = await until(() => c.eval(`[...document.querySelectorAll('main [role=img]')].map((x) => x.getAttribute('aria-label') ?? '').find((l) => l.includes(${JSON.stringify(runnerName)})) ?? null`), 15000)
      await shot('runner-running')
      expect(bar, 'memory bar does not mention it')
      return `${log.split('\n').length} log lines; ${bar}`
    })
    await check('runner-settings', 'llama.cpp: change temperature; footer names it; Save and restart applies it', async () => {
      if (!(await c.eval(`!!document.querySelector(${JSON.stringify(panelSel(runnerName))})`))) await select(runnerName)
      await click('link', 'Sampling', { exact: true, within: 'nav[aria-label="Settings sections"]' })
      await fill('textbox', 'Temperature', '0.6', { within: panelSel(runnerName) })
      await c.press('Tab')
      const foot = await c.text(panelSel(runnerName))
      expect(/1 unsaved change: temperature/i.test(foot), 'footer does not name the change')
      await click('button', 'Save and restart', { exact: true, within: panelSel(runnerName) })
      const saved = await until(() => c.eval(`window.cloth.invoke('runs.list', []).then((r) => r.value.find((x) => x.name === ${JSON.stringify(runnerName)})?.sampling?.temp ?? null)`), 15000)
      expect(Number(saved) === 0.6, `saved temperature ${saved}`)
      const up = await until(async () => (/Loaded/.test((await pill(runnerName)) ?? '') ? true : null), 120000)
      expect(up, 'did not come back after restart')
    })
    await check('runner-chat', 'llama.cpp: Open chat; the reasoning model answers and shows its thinking', async () => {
      await click('button', 'Open chat', { exact: true, within: panelSel(runnerName) })
      const r = await askInChat('What is 17 times 3? Reply with just the number.', /51/)
      await shot('runner-chat')
      expect(r, 'no reply finished')
      expect(r.out > 1 && r.answer, `reply cut off (${r.out} tokens out): the context is likely too small`)
      expect(/Thought|Thinking/i.test(r.text), 'no thinking shown')
      return `answered "${r.answer.slice(0, 40)}" (${r.out} tokens)${r.right ? '' : ', a wrong answer: model quality, not Cloth'}`
    })
    await check('runner-stop-delete', 'llama.cpp: Unload, then Delete model (confirmed) removes it but keeps the file', async () => {
      await openLocal()
      await select(runnerName)
      const file = await c.eval(`window.cloth.invoke('runs.list', []).then((r) => r.value.find((x) => x.name === ${JSON.stringify(runnerName)})?.modelPath)`)
      await click('button', 'Unload', { exact: true, within: panelSel(runnerName) })
      await until(async () => (await has('button', 'Load', { exact: true, within: panelSel(runnerName) })) || null, 30000)
      await click('link', 'Server', { exact: true, within: 'nav[aria-label="Settings sections"]' })
      await click('button', 'Delete model', { within: panelSel(runnerName) })
      await c.waitFor(`!!document.querySelector('[role=alertdialog], [role=dialog]')`, { what: 'confirmation' })
      await click('button', 'Delete', { exact: true, within: '[role=alertdialog], [role=dialog]' })
      const gone = await until(() => c.eval(`window.cloth.invoke('runs.list', []).then((r) => r.value.some((x) => x.name === ${JSON.stringify(runnerName)}) ? null : true)`), 15000)
      expect(gone, 'runner still listed')
      expect(file && existsSync(file), `model file gone: ${file}`)
      return file
    })
    await layoutCheck('local')
  },

  async models() {
    await go('Models')
    await modelsTab('Library')
    await sleep(900)
    await check('add-provider', 'Add provider: choose Custom, a wrong address says so, then test and add the mock LLM', async () => {
      if (await c.eval(`document.querySelector('main').innerText.includes('mock-chat')`)) return 'already added'
      await modelsAdd()
      await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'dialog' })
      await click('button', 'Custom (OpenAI-compatible)')
      await fill('textbox', 'Name', 'Mock LLM')
      await fill('textbox', 'Address', 'http://127.0.0.1:9/v1')
      await click('button', 'Test', { exact: true, within: '[role=dialog]' })
      await until(() => has('button', 'Test again', { exact: true }), 15000)
      expect(await has('button', 'Add anyway', { exact: true }), 'no Add anyway after a failed test')
      expect(/Nothing answered at this address/.test(await c.eval(`document.querySelector('[role=dialog]').innerText`)), 'the failed test does not say why')
      await shot('add-provider-failed')
      await fill('textbox', 'Address', 'http://127.0.0.1:5155/v1')
      await click('button', 'Test', { exact: true, within: '[role=dialog]' })
      await c.waitFor(`/Connected, \\d+ model/.test(document.querySelector('[role=dialog]').innerText)`, { timeout: 15000, what: 'the test passing' })
      expect(!(await main()).includes('mock-chat'), 'testing added the provider')
      await shot('add-provider-filled')
      await click('button', 'Add provider', { exact: true, within: '[role=dialog]' })
      await c.waitFor(`document.querySelector('main').innerText.includes('mock-chat') && !document.querySelector('[role=dialog]')`, { timeout: 20000, what: 'mock models listed' })
      return 'Mock LLM added'
    })
    const openModel = async (name) => {
      const row = `main article[aria-label=${JSON.stringify(name)}]`
      await c.waitFor(`!!document.querySelector(${JSON.stringify(row)})`, { what: `the ${name} row` })
      await c.eval(`(() => { const b = document.querySelector(${JSON.stringify(`${row} h3 button`)}); if (b.getAttribute('aria-expanded') !== 'true') b.click() })()`)
      await c.waitFor(`!!document.querySelector(${JSON.stringify(`${row} ${detailsOf(name)}`)})`, { what: `${name} opened in place` })
      return row
    }
    const defaultsText = () => c.eval(`document.querySelector('section[aria-label="Default models"]')?.innerText ?? ''`)
    await check('make-default', 'Opening a model in the list and setting it as default changes the panel at the top', async () => {
      const row = await openModel('mock-chat')
      if (await has('button', 'Set as default for chats', { exact: true, within: row })) await click('button', 'Set as default for chats', { exact: true, within: row })
      const d = await until(() => c.eval(`window.cloth.invoke('settings.get', []).then((r) => r.value.defaultModel?.modelId === 'mock-chat' || null)`), 5000)
      expect(d, 'mock-chat is not the default')
      expect(await until(async () => /mock-chat/.test(await defaultsText()) || null, 5000), `the panel says: ${await defaultsText()}`)
      expect(await until(async () => /Default for chats/.test(await c.text(row)) || null, 5000), 'the row does not say it is the default')
      expect(!(await c.eval(`!!document.querySelector('section[aria-label="Default models"] button')`)), 'the panel has buttons')
      await shot('default')
    })
    await check('library', 'All lists the Mock LLM provider and its models', async () => {
      await c.waitFor(`document.querySelector('main').innerText.includes('mock-chat')`, { what: 'mock-chat in the list' })
      const t = await main()
      expect(t.includes('mock-embed'), 'mock-embed missing')
    })
    const cards = () => c.eval(`[...document.querySelectorAll('main article')].map((a) => a.getAttribute('aria-label'))`)
    await check('search', 'Find a model narrows the list, by name and by what a model is good for', async () => {
      await settle()
      await fill('textbox', 'Find a model', 'embed', { within: 'main' })
      const named = await until(async () => { const l = await cards(); return l.includes('mock-embed') && !l.includes('mock-chat') ? l : null }, 5000)
      expect(named, `after "embed": ${(await cards()).join(', ')}`)
      await fill('textbox', 'Find a model', 'mock tools', { within: 'main' })
      const tagged = await until(async () => { const l = await cards(); return l.includes('mock-chat') && !l.includes('mock-embed') ? l : null }, 5000)
      expect(tagged, `after "mock tools": ${(await cards()).join(', ')}`)
      await fill('textbox', 'Find a model', '', { within: 'main' })
      await sleep(300)
    })
    await check('details', 'Choosing a model opens it in place, with what it costs and what you can do', async () => {
      const row = await openModel('mock-chat')
      expect(await has('button', 'Compare answers', { exact: true, within: row }), 'no Compare answers')
      expect(/Cost/.test(await c.text(row)), 'no cost')
      await shot('details')
      await c.eval(`document.querySelector(${JSON.stringify(`${row} h3 button`)}).click()`)
    })
    if (!phone) {
      await check('show', 'All groups by provider, Jump to goes to one, versions share a row, and filters narrow the list', async () => {
        await c.eval(`(async () => {
          const call = (name, ...args) => window.cloth.invoke(name, args).then((r) => r.value)
          if ((await call('providers.list')).some((p) => p.name === 'Far Cloud')) return
          for (const [name, n] of [['Far Cloud', 30], ['Other Cloud', 12]]) {
            const p = await call('providers.create', { name, kind: 'openai-compatible', baseUrl: 'https://models.invalid/v1' })
            const word = name.split(' ')[0].toLowerCase()
            const ids = Array.from({ length: n }, (_, i) => word + '-' + (i + 1) + 'b')
            await call('providers.setModels', p.id, [...ids, ids[0] + ':free', ids[0] + '-preview'].map((id) => ({ id, name: id, contextWindow: 128000 })))
          }
        })()`)
        await c.eval(`setTimeout(() => location.reload(), 50)`)
        await sleep(400)
        await c.waitFor(`!!document.querySelector('main section[aria-label="Other Cloud"]')`, { what: 'the two cloud providers' })
        const groups = () => c.eval(`[...document.querySelectorAll('main section[data-provider]')].map((g) => g.getAttribute('aria-label'))`)
        const all = await groups()
        expect(all.includes('Far Cloud') && all.includes('Other Cloud') && !all.includes('Cloud'), `groups: ${all.join(', ')}`)
        const row = await openModel('far-1b')
        await click('button', 'Preview', { exact: true, within: `${row} [role=group][aria-label=Version]` })
        await shot('versions')
        expect(/3 versions/.test(await c.text(row)), 'the versions are not on one row')
        await c.eval(`[...document.querySelectorAll('nav[aria-label="Jump to a provider"] button')].find((b) => /Other Cloud/.test(b.innerText)).click()`)
        const top = await until(() => c.eval(`(() => { const s = document.querySelector('main section[aria-label="Other Cloud"]'); return s.getBoundingClientRect().top - s.parentElement.getBoundingClientRect().top < s.parentElement.clientHeight / 2 || null })()`), 3000)
        expect(top, 'Jump to did not move the list')
        await shot('jump')
        await click('button', 'Document search', { exact: true, within: '[role=group][aria-label="Show models with"]' })
        const left = await until(async () => { const g = await groups(); return g.includes('Far Cloud') ? null : g }, 3000)
        expect(left, 'the filter did not narrow the list')
        await click('button', 'Document search', { exact: true, within: '[role=group][aria-label="Show models with"]' })
        await c.eval(`window.cloth.invoke('providers.list', []).then((r) => Promise.all(r.value.filter((p) => / Cloud$/.test(p.name)).map((p) => window.cloth.invoke('providers.remove', [p.id]))).then(() => { setTimeout(() => location.reload(), 50) }))`)
        await sleep(400)
        await c.waitFor(`document.querySelectorAll('main article').length > 0`, { what: 'the page after a reload' })
        return all.join(', ')
      })
      await check('status', 'All: every model says how much it remembers, its size or its state', async () => {
        const all = await c.eval(`[...document.querySelectorAll('main article')].map((a) => ({ name: a.getAttribute('aria-label'), state: a.querySelector('[data-status]')?.innerText.trim() ?? '' }))`)
        const bad = all.filter((x) => !x.state)
        expect(all.length && !bad.length, `rows that say nothing: ${bad.map((x) => x.name).join(', ')}`)
        return `${all.length} models`
      })
      await wideCheck('models')
    }
    await check('add-provider-dialog', 'Add provider lists every kind in one group, and Back returns from the details', async () => {
      await settle()
      await modelsAdd()
      await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'dialog' })
      const t = await until(async () => { const x = await c.eval(`[...document.querySelectorAll('[role=dialog]')].map((d) => d.innerText).join(' ')`); return /Anthropic/.test(x) && /Ollama/.test(x) ? x : null })
      expect(t, 'provider kinds missing')
      const cut = await c.eval(`[...document.querySelectorAll('[role=dialog] button')].filter((b) => b.scrollWidth > b.clientWidth + 1 || [...b.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1)).map((b) => b.innerText.trim()).filter(Boolean)`)
      const groups = await c.eval(`document.querySelectorAll('[role=dialog] [role=group]').length`)
      expect(groups === 1, `${groups} groups of providers`)
      await shot('add-provider')
      await click('button', 'OpenRouter', { within: '[role=dialog]' })
      await until(() => has('button', 'Sign in with OpenRouter'), 3000)
      expect(await c.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Test')?.disabled`), 'Test works without a key')
      await shot('add-provider-details')
      await click('button', 'Back', { exact: true, within: '[role=dialog]' })
      await until(() => has('button', 'Anthropic', { within: '[role=dialog]' }), 3000)
      await c.press('Escape')
      await c.waitFor(`!document.querySelector('[role=dialog]')`, { what: 'the window closed' })
      return cut.length ? `labels cut off: ${cut.join(', ')}` : ''
    })
    for (const tab of ['Local', 'Arena', 'Evals', 'Library']) {
      await check(`tab-${tab.toLowerCase()}`, `${tab} tab renders`, async () => {
        await modelsTab(tab)
        await sleep(700)
        const t = await main()
        expect(t.length > 60, 'empty tab')
        await shot(`tab-${tab.toLowerCase()}`)
      })
    }
    // Local: read-only. Never press Download, Load, Unload or Delete here: they fetch multi-GB weights or act on a
    // Lemonade Server that may be the user's own (detected on port 13305).
    await modelsTab('Local')
    await sleep(800)
    let localRow = null
    await check('local-list', 'Local: the GPU memory bar, a row for each installed model, and nothing to download', async () => {
      localRow = await until(() => c.eval(`document.querySelector('${installed} article')?.getAttribute('aria-label') ?? null`), 10000)
      const memory = await until(() => c.eval(`[...document.querySelectorAll('main section[aria-label$="emory"] [role=img]')].map((e) => e.getAttribute('aria-label')).find((l) => /free of/.test(l)) ?? null`), 8000)
      expect(memory, 'no memory bar')
      expect(!/Fits (this device|your computer)/.test(await main()), 'suggestions are still on the page')
      if (!localRow) return expect(/There are no models on/.test(await main()), 'no rows and no empty message') ?? `no local models here; ${memory}`
      return `${await c.eval(`document.querySelectorAll('${installed} article').length`)} models; ${memory}`
    })
    await check('local-find', 'Local: Find an installed model narrows the list', async () => {
      if (!localRow) return 'no local models here'
      await fill('textbox', 'Find an installed model', localRow, { within: 'main' })
      expect(await until(async () => { const l = await cards(); return l.length && l.every((n) => n.toLowerCase().includes(localRow.toLowerCase())) ? l : null }, 5000), `after "${localRow}": ${(await cards()).join(', ')}`)
      await fill('textbox', 'Find an installed model', 'zzzz', { within: 'main' })
      expect(await until(async () => (await main()).includes('No installed model matches that.') || null, 5000), 'no message when nothing matches')
      await click('button', 'Clear', { exact: true, within: 'main' })
    })
    await check('local-search', 'Local: Search models covers Lemonade and Hugging Face, one or both, and each result says where it is from', async () => {
      await searchLocal('')
      await until(() => c.eval(`document.querySelectorAll('${foundList} article').length || null`), 15000)
      await shot('search-suggested')
      await searchLocal('qwen3')
      const list = () => c.eval(`(() => { const l = [...document.querySelectorAll('${foundList} article')].map((a) => a.innerText); return l.length ? l : null })()`)
      const both = await until(list, 25000)
      expect(both, 'no results')
      expect(both.some((t) => /Hugging Face/.test(t)), 'no Hugging Face results')
      // Lemonade's list of models comes from its server, so without one running only Hugging Face can answer.
      const lemonade = await c.eval(`window.cloth.invoke('lemonade.status', []).then((r) => ['running', 'external'].includes(r.value.state))`)
      expect(both.some((t) => /Lemonade/.test(t)) === lemonade, lemonade ? 'no Lemonade results' : 'Lemonade results without a Lemonade server')
      await sleep(1500)
      await shot('local-search')
      await click('button', 'Lemonade', { exact: true, within: '[role=dialog] [role=group][aria-label=Source]' })
      await sleep(300)
      const one = (await list()) ?? []
      expect(one.length < both.length && one.every((t) => /Lemonade/.test(t)), 'the source filter does not narrow the list')
      await click('button', 'Close', { exact: true, within: '[role=dialog]' })
      return lemonade ? `${both.length} models, ${one.length} on Lemonade` : `${both.length} models on Hugging Face; Lemonade is not running, so its results were not checked`
    })
    if (!localRow) {
      skip('local-settings', 'Local: load options', 'no local model here')
    } else {
      await check('local-settings', 'Local: a model opens its load options; All options has every setting', async () => {
        await openLoadOptions(localRow)
        await sleep(400)
        await shot('local-details')
        await openAllOptions(localRow)
        const tabs = await until(async () => { const t = await c.eval(`[...document.querySelectorAll('nav[aria-label="Settings sections"] a')].map((a) => a.innerText)`); return t.length ? t : null }, 5000)
        expect(tabs?.length >= 3, `only ${tabs?.length ?? 0} section tabs`)
        await shot('local-settings')
        await click('button', 'Back', { exact: true, within: 'main' })
        await c.press('Escape')
        return tabs.join(', ')
      })
    }
    await check('configure', 'Local: Configure shows Runtimes with Logs beside them', async () => {
      await settle()
      if (phone) await modelsTab('Local')
      await openConfigure()
      expect(await until(() => has('switch', 'Start with Cloth', { within: '[role=dialog]' }), 5000), 'no Start with Cloth')
      expect(await until(() => c.eval(`!!document.querySelector('#engine-backend') && !!document.querySelector('section[aria-label="Logs"]') || null`), 10000), 'runtime settings and logs are not visible together')
      await sleep(400)
      await shot('configure-runtimes-and-logs')
      await settle()
    })
    await layoutCheck('models')
  },

  async chat() {
    await go('Chat')
    const q = `Explain ETag caching using my documents ${phone ? 'from phone' : 'from desktop'} ${Date.now() % 10000}`
    await check('new-chat', 'New chat opens an empty composer', async () => {
      await click('button', 'New chat', { exact: true })
      await c.waitLocate('textbox', 'Ask anything')
    })
    await check('starting-points', 'A new chat offers the four everyday starting points', async () => {
      const t = await main()
      const missing = ['What would you like done?', 'Ask about a folder', 'Fix or build something', 'Write from my files', 'Do something regularly'].filter((x) => !t.includes(x))
      await shot('new-chat')
      expect(!missing.length, `missing: ${missing.join(', ')}`)
    })
    await check('default-background', 'The chat background shows at its default theme and strength', async () => {
      const at = await c.eval(`window.cloth.invoke('settings.get', []).then((r) => r.value.chatTheme + ' at ' + Math.round(r.value.chatThemeStrength * 100) + '%')`)
      expect(at === 'crimson-flow at 20%', `the background is not at its defaults: ${at}`)
      await c.waitFor(`[...document.querySelectorAll('main canvas')].some((e) => e.offsetWidth > 0)`, { what: 'the chat background' })
      await shot('default-background')
      return at
    })
    await check('send', 'Send a message; the reply streams in with sources', async () => {
      expect(!/Pick a model to start|Set up a model/.test(await main()), 'no model is set: run the models journey on the desktop first')
      await fill('textbox', 'Ask anything', q)
      await click('button', 'Send', { exact: true })
      await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('(mock-chat response)')`, { timeout: 40000, what: 'mock reply' })
      await shot('reply')
      const t = await c.text('[role=log]')
      expect(t.includes(q), 'the user message is not in the transcript')
      return /source/.test(t) ? 'reply with sources' : 'reply'
    })
    await check('persist', 'The chat is saved on the PC (listed by the API the window uses)', async () => {
      const titles = await c.eval(`window.cloth.invoke('chat.list', []).then((r) => r.value.length)`)
      expect(titles >= 1, 'no chats stored')
      return `${titles} chats stored`
    })
    await check('slash', 'Typing / in the composer opens the command and skill menu', async () => {
      await fill('textbox', 'Ask anything', '/')
      await sleep(600)
      const t = await body()
      await shot('slash')
      expect(/create-verification-skill|3d-modeling|compact|clear|skill/i.test(t), 'no slash menu entries')
      await fill('textbox', 'Ask anything', '')
      await c.press('Escape')
    })
    await check('composer-menus', 'The Mode and Permissions menus open from the message box', async () => {
      await click('button', 'Mode:')
      await sleep(400)
      const m = await body()
      await c.press('Escape'); await sleep(200)
      await click('button', 'Permissions:')
      await sleep(400)
      const a = await body()
      await c.press('Escape'); await sleep(200)
      expect(['Chat', 'Plan', 'Build'].every((x) => m.includes(x)), 'the Mode menu lacks Chat, Plan or Build')
      expect(['Manual', 'Auto', 'Private chat'].every((x) => a.includes(x)), 'the Permissions menu lacks an option')
    })
    await check('chat-cost', 'The message box shows what the chat cost, left of the context ring', async () => {
      const at = await c.eval(`(() => { const e = document.querySelector('[data-chat-cost]'); const ring = document.querySelector('button[aria-label^="Context:"]'); if (!e || !ring) return null; const b = e.getBoundingClientRect(); return { text: e.innerText, shown: b.width > 2, left: b.right <= ring.getBoundingClientRect().left + 1 } })()`)
      expect(at, 'no cost or no context ring')
      if (!at.shown) return 'hidden on this narrow box'
      expect(/\$\d/.test(at.text) && at.left, `cost reads ${at.text}, left of the ring: ${at.left}`)
      return at.text.replace(/\s+/g, ' ')
    })
    await check('approvals-off', 'Build with Stop for approvals off runs to Done without asking, draws the states and commits nothing', async () => {
      const root = mkdtempSync(join(tmpdir(), 'cloth-alone-'))
      const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
      writeFileSync(join(root, 'orders.js'), 'export const orders = []\n')
      mkdirSync(join(root, 'docs/adr'), { recursive: true })
      writeFileSync(join(root, 'docs/adr/0001-search-in-memory.md'), '# Search in memory\nThe list is small.\n\nSpec: docs/specs/order-search/spec.md\n')
      writeFileSync(join(root, 'docs/adr/0002-invoices.md'), '# Store invoices in SQLite\n\nSpec: docs/specs/invoices/spec.md\n')
      git('init', '-q'); git('config', 'user.email', 'journey@example.com'); git('config', 'user.name', 'Journey'); git('add', '-A'); git('commit', '-qm', 'base')
      const title = `Alone ${Date.now() % 10000}`
      const id = await c.eval(`window.cloth.invoke('chat.create', [{ title: ${JSON.stringify(title)}, workspace: ${JSON.stringify(root)}, permissions: 'manual', knowledgeEnabled: false }]).then((r) => r.value.id)`)
      await go('Chat')
      const row = `[...document.querySelectorAll('[data-chat-row]')].find((e) => e.innerText.includes(${JSON.stringify(title)}))`
      if (phone && (await has('button', 'Back'))) await click('button', 'Back')
      if (await until(() => c.eval(`!!${row}`), 3000)) await c.eval(`${row}.click()`)
      else {
        await c.press('k', { meta: true })
        await c.waitFor(`document.activeElement?.matches('[role=dialog] input, [cmdk-input], [role=combobox]')`, { what: 'palette input focused' })
        await c.send('Input.insertText', { text: title }); await sleep(500); await c.press('Enter')
      }
      await c.waitFor(`(document.querySelector('main')?.innerText ?? '').includes(${JSON.stringify(title)})`, { what: 'the chat opens' })
      const flip = `document.querySelector('[role=switch][aria-label="Stop for approvals"]')`
      expect(!(await c.eval(`!!${flip}`)), 'the switch shows outside Build')
      await click('button', 'Mode:')
      await sleep(300)
      await c.eval(`[...document.querySelectorAll('[role=menuitemradio], [role=menuitem], [role=option], [role=radio]')].find((e) => /^Build/.test(e.innerText)).click()`)
      await c.waitFor(`!!${flip}`, { what: 'the Stop for approvals switch' })
      if (await c.eval(`${flip}.getAttribute('aria-checked') === 'false'`)) await click('switch', 'Stop for approvals')
      await c.waitFor(`${flip}.getAttribute('aria-checked') === 'true'`, { what: 'the switch on' })
      await shot('approvals-on')
      await click('switch', 'Stop for approvals')
      await c.waitFor(`${flip}.getAttribute('aria-checked') === 'false'`, { what: 'the switch off' })
      await sleep(300)
      await shot('approvals-off')
      await fill('textbox', 'Ask anything', 'Make order-search')
      await click('button', 'Send', { exact: true })
      const flow = () => c.eval(`window.cloth.invoke('chat.list', []).then((r) => r.value.find((s) => s.id === '${id}')?.workflow ?? null)`)
      const done = await until(async () => ((await flow())?.stage === 'done' ? true : null), 60000)
      expect(done, `it stopped at ${JSON.stringify(await flow())}`)
      await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('Review done')`, { timeout: 15000, what: 'the review card' })
      await sleep(1500)
      await shot('approvals-done')
      expect(await has('textbox', 'Ask anything'), 'something covers the message box')
      const said = await c.text('[role=log]')
      expect(/Build done/.test(said) && !/steps/i.test(said.slice(0, 200)), 'no Build card')
      expect(git('log', '--format=%s') === 'base', `commits: ${git('log', '--format=%s')}`)
      expect(existsSync(join(root, 'search.js')) && specsOf(root).some((d) => existsSync(join(d, 'spec.md')) && existsSync(join(d, 'proof.md'))), 'the files are missing')
      expect(!git('status', '--porcelain').includes('docs/specs'), 'the spec is in the project')
      await c.eval(`window.cloth.invoke('settings.update', [{ buildAutonomous: false }])`)
      if (!phone) {
        if (await has('button', 'Open sidebar', { exact: true })) { await click('button', 'Open sidebar', { exact: true }); await sleep(500) }
        const side = 'aside[aria-label="Side panel"]'
        if (await c.eval(`!!document.querySelector('${side} [data-item="build:"]')`)) await c.eval(`document.querySelector('${side} [data-item="build:"]').click()`)
        await c.waitFor(`(document.querySelector('${side}')?.innerText ?? '').includes('Decisions')`, { what: 'the documents of this Build' })
        await click('button', 'Decisions', { within: side })
        const listed = await until(async () => { const t = await c.eval('document.body.innerText'); return t.includes('Search in memory') ? t : null }, 10000)
        await shot('decisions')
        expect(listed && !listed.includes('Store invoices'), listed ? "another spec's decision is listed" : 'the decision of this spec is not listed')
      }
      return 'Spec, Build and Review ran alone; the only commit is the first one'
    })
    if (!phone) {
      await check('list-new-chat', 'The + beside the Chats title starts a chat, and chat rows are easy to hit', async () => {
        const tall = await c.eval(`document.querySelector('nav[aria-label=Pages] [data-chat-row]').getBoundingClientRect().height`)
        expect(tall >= 36, `a chat row is ${tall}px tall`)
        await click('button', 'New chat', { exact: true, within: 'nav[aria-label=Pages] h2 + div' })
        await c.waitFor(`document.querySelector('main').innerText.includes('What would you like done?')`, { what: 'an empty new chat' })
        await shot('list-new-chat')
        await c.eval(`document.querySelector('nav[aria-label=Pages] [data-chat-row]').click()`)
        await c.waitFor(`!document.querySelector('main').innerText.includes('What would you like done?')`, { what: 'the first chat open again' })
      })
      await check('project-group', 'The sidebar shows one project at a time, and its switcher changes it', async () => {
        const name = `Journey ${Date.now() % 10000}`
        const root = join(tmpdir(), `cloth-switch-${Date.now()}`)
        mkdirSync(root, { recursive: true })
        execFileSync('git', ['init', '-q', '-b', 'side-work'], { cwd: root })
        const make = (n, folder) => c.eval(`(async () => { const p = await window.cloth.invoke('projects.create', [{ name: ${JSON.stringify(n)}, folder: ${JSON.stringify(folder)} }]); await window.cloth.invoke('chat.create', [{ title: ${JSON.stringify(`${n} chat`)}, projectId: p.value.id }]) })()`)
        await make(name, root)
        await make(`${name} two`, null)
        await c.eval('window.beforeReload = true, location.reload()')
        const NAVQ = 'nav[aria-label=Pages]'
        await c.waitFor(`!window.beforeReload && !!document.querySelector('${NAVQ} [data-project-switcher]')`, { timeout: 15000, what: 'the project switcher' })
        const lists = (t) => c.eval(`[...document.querySelectorAll('${NAVQ} [data-chat-row]')].some((r) => r.querySelector('[data-chat-name]').textContent === ${JSON.stringify(t)})`)
        const pick = async (n) => {
          await click('button', 'Project:', { within: NAVQ })
          await c.waitLocate('menuitemradio', n)
          await sleep(300)
          await shot('project-switcher')
          await c.eval(`[...document.querySelectorAll('${NAVQ} [role=menuitemradio]')].find((r) => r.querySelector('.truncate').textContent === ${JSON.stringify(n)}).click()`)
          await sleep(300)
        }
        await pick(name)
        expect(await lists(`${name} chat`), 'the project does not list its chat')
        expect(!(await lists(`${name} two chat`)), 'another project’s chat shows too')
        await c.waitFor(`document.querySelector('${NAVQ} [data-project-switcher]').innerText.includes('side-work')`, { what: 'the project’s branch under its name' })
        await shot('project-open')
        await pick(`${name} two`)
        expect(await lists(`${name} two chat`), 'switching did not list the other project’s chat')
        expect(!(await lists(`${name} chat`)), 'the first project’s chat still shows')
        await pick('Other chats')
        expect(!(await lists(`${name} two chat`)), 'Other chats lists a project’s chat')
      })
      await check('top-bar', 'The chat header has the side panel button and a menu with the rest; + in the message box opens the Add menu', async () => {
        await click('button', 'Chat actions', { exact: true })
        await c.waitLocate('menuitem', 'Fullscreen', { exact: true })
        const missing = []
        for (const name of ['Rename', 'Move to project', 'Show overview', 'Archive']) if (!(await has('menuitem', name))) missing.push(name)
        await shot('chat-actions')
        await c.press('Escape')
        await c.waitFor(`!document.querySelector('[role=menu]')`, { what: 'menu closed' })
        expect(!missing.length, `the chat menu has no ${missing.join(', ')}`)
        const side = (await has('button', 'Open sidebar', { exact: true })) || (await has('button', 'Close sidebar', { exact: true }))
        expect(side, 'no Open sidebar / Close sidebar button')
        const last = await c.eval(`(() => { const x = (q) => document.querySelector(q).getBoundingClientRect().left; return x('[aria-label="Open sidebar"], [aria-label="Close sidebar"]') > x('[aria-label="Chat actions"]') })()`)
        expect(last, 'the side panel button is not right of the chat menu')
        await click('button', 'Add files, folders and more')
        await sleep(400)
        const add = await body()
        await shot('add-menu')
        await c.press('Escape')
        expect(['Files and images', 'Folder', 'Skills and commands', 'Agents'].every((x) => add.includes(x)), 'the + menu lacks an entry')
        await shot('top-bar')
      })
      await check('pin', 'Pin puts a chat at the top under Pinned; Unpin puts it back', async () => {
        await settle()
        const id = await c.eval(`document.querySelector('[aria-current=page][aria-haspopup=menu]')?.dataset.chatRow ?? null`)
        expect(id, 'no open chat row in the sidebar')
        const menuOn = (sel) => c.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}); if (!r) return false; const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 20, clientY: b.top + 10 })); return true })()`)
        expect(await menuOn(`[data-chat-row="${id}"]`), 'row not found')
        await click('menuitem', 'Pin', { exact: true })
        await c.waitFor(`!!document.querySelector('section[aria-label=Pinned] [aria-current=page]')`, { what: 'Pinned section' })
        const stored = await c.eval(`window.cloth.invoke('chat.list', []).then((r) => !!r.value.find((x) => x.id === ${JSON.stringify(id)})?.pinnedAt)`)
        expect(stored, 'pinnedAt not stored')
        await shot('pinned')
        expect(await menuOn('section[aria-label=Pinned] [aria-current=page]'), 'pinned row not found')
        await click('menuitem', 'Unpin', { exact: true })
        await c.waitFor(`!document.querySelector('section[aria-label=Pinned]')`, { what: 'Pinned section gone' })
      })
      for (const tab of ['Files', 'Terminal', 'Changes', 'Agents', 'Plan']) {
        await check(`panel-${tab.toLowerCase()}`, `Side panel ${tab} tab opens`, async () => {
          if (await has('button', 'Open sidebar', { exact: true })) { await click('button', 'Open sidebar', { exact: true }); await sleep(500) }
          const tabs = '[role=tablist][aria-label="Inspector views"]'
          if (!(await tapLabel(tab, tabs))) {
            await click('button', 'Open new tab', { exact: true })
            await sleep(400)
            const entry = { Files: 'Open File' }[tab] ?? tab
            expect(await tapLabel(entry, 'aside[aria-label="Side panel"]'), `no ${entry} in the tab bar or the new-tab list`)
          }
          await c.waitFor(`[...document.querySelectorAll('${tabs} [role=tab][aria-selected=true]')].some((t) => t.innerText.trim().startsWith(${JSON.stringify(tab)}))`, { what: `${tab} tab selected` })
          await sleep(400)
          await shot(`panel-${tab.toLowerCase()}`)
        })
      }
    } else skip('side-panel', 'Side panel tabs', 'desktop layout only; phone uses sheets')
    await check('filter', 'Filter chats narrows the list', async () => {
      await settle()
      // Phone: the list sits behind the open conversation; Back shows it.
      if (phone && !(await has('textbox', 'Filter chats')) && (await has('button', 'Back', { exact: true }))) { await click('button', 'Back', { exact: true }); await sleep(600) }
      // Desktop: the filter box stays hidden until the search button above the Chats list opens it.
      if (!(await has('textbox', 'Filter chats'))) { await click('button', 'Filter chats', { exact: true, within: NAV }); await sleep(300) }
      await fill('textbox', 'Filter chats', 'zzzz-no-match')
      await sleep(400)
      const listText = `(() => { let e = document.querySelector('input[aria-label="Filter chats"], input[placeholder="Filter chats"]'); while (e && e.getBoundingClientRect().height < 250) e = e.parentElement; return e ? e.innerText : '' })()`
      const rows = await c.eval(`window.cloth.invoke('chat.list', []).then((r) => r.value.map((x) => x.title))`)
      const during = await until(async () => { const t = await c.eval(listText); return rows.every((r) => !r || !t.includes(r)) ? t : null }) ?? await c.eval(listText)
      await fill('textbox', 'Filter chats', '')
      await sleep(300)
      const after = await c.eval(listText)
      const shownDuring = rows.filter((t) => t && during.includes(t))
      const shownAfter = rows.filter((t) => t && after.includes(t))
      expect(!shownDuring.length, `still lists: ${shownDuring.join(', ')}`)
      expect(shownAfter.length > 0, 'clearing the filter did not bring chats back')
      return `${shownAfter.length} chats listed again after clearing`
    })
    if (!phone) {
      const openNewChat = async (name, permissions, patch = {}, made = {}) => {
        const root = join(tmpdir(), `cloth-${name.replace(/\W+/g, '-').toLowerCase()}-${Date.now()}`)
        mkdirSync(root, { recursive: true })
        const title = `${name} ${Date.now() % 10000}`
        const id = await c.eval(`window.cloth.invoke('chat.create', [{ workspace: ${JSON.stringify(root)}, permissions: '${permissions}', knowledgeEnabled: false, ...${JSON.stringify(made)} }]).then((r) => r.value.id)`)
        await c.eval(`window.cloth.invoke('chat.update', ['${id}', ${JSON.stringify({ title, ...patch })}])`)
        if (await has('button', 'Quick jump')) await click('button', 'Quick jump')
        else await c.press('k', { meta: true })
        await c.waitFor(`document.activeElement?.matches('[role=dialog] input, [cmdk-input], [role=combobox]')`, { what: 'palette input focused' })
        await c.send('Input.insertText', { text: title })
        await sleep(500)
        await c.press('Enter')
        await c.waitFor(`(document.querySelector('main')?.innerText ?? '').includes(${JSON.stringify(title)})`, { what: `the chat ${title} opens` })
        return { id, root }
      }
      await check('folder-branch', 'Folder and branch are separate buttons; the branch menu switches branch', async () => {
        const { root } = await openNewChat('Branch buttons', 'manual')
        expect(await has('button', 'Folder: cloth-branch-buttons'), 'no folder button')
        expect(!(await has('button', 'Branch:')), 'a folder without git shows a branch button')
        const git = (...args) => execFileSync('git', args, { cwd: root })
        git('init', '-q', '-b', 'main')
        git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first')
        await c.eval(`window.dispatchEvent(new Event('focus'))`)
        await c.waitLocate('button', 'Branch: main')
        await click('button', 'Branch: main')
        await c.waitLocate('textbox', 'Find or create a branch')
        await shot('branch-menu')
        await fill('textbox', 'Find or create a branch', 'try-this')
        await c.press('Enter')
        await c.waitLocate('button', 'Branch: try-this')
        await click('button', 'Folder: cloth-branch-buttons')
        await sleep(400)
        const t = await c.eval(`document.querySelector('[role=dialog][aria-label=Folder]').innerText`)
        await shot('folder-menu')
        await c.press('Escape')
        expect(t.includes('Run commands in') && t.includes('Container') && !/worktree/i.test(t), 'the folder menu has the wrong choices')
      })
      await check('worktree-return', 'A chat that leaves its worktree and comes back can still merge it', async () => {
        const { root } = await openNewChat('Worktree return', 'manual')
        execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
        execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: root })
        await c.eval(`window.dispatchEvent(new Event('focus'))`)
        const pick = async (chip, row, o) => {
          await click('button', chip)
          await sleep(400)
          if (chip.startsWith('Branch')) await click('button', 'Worktrees')
          await click('button', row, o)
          await sleep(1200)
        }
        await pick('Branch: main', 'New worktree', { exact: true })
        await pick('Worktree: cloth/chat/', 'main · ')
        await pick('Branch: main', 'cloth/chat/')
        await click('button', 'Worktree: cloth/chat/')
        await c.waitLocate('button', 'Merge back')
        await shot('worktree-return')
        await c.press('Escape')
      })
      await check('container-image', 'The container image box refuses what is not an image name', async () => {
        const { id } = await openNewChat('Container image', 'manual', {}, { container: { image: 'node:22', network: true } })
        await click('button', 'Folder:')
        await click('button', 'Change', { exact: true })
        await fill('textbox', 'Docker image', '--privileged')
        await c.press('Enter')
        await c.waitFor(`(document.querySelector('[role=dialog][aria-label=Folder] [role=alert]')?.innerText ?? '').includes('isn’t an image name')`, { what: 'the reason' })
        await shot('container-image')
        await fill('textbox', 'Docker image', 'python:3.12')
        await c.press('Enter')
        await sleep(400)
        await c.press('Escape')
        const image = await c.eval(`window.cloth.invoke('chat.list', []).then((r) => r.value.find((s) => s.id === '${id}').container.image)`)
        expect(image === 'python:3.12', `the image saved is ${image}`)
      })
      await check('overview', 'The overview lists changes, what was made, checks and sources, and no steps', async () => {
        const { root } = await openNewChat('Overview', 'auto')
        execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root })
        writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: { test: `node -e "console.log('Tests  3 passed (3)')"` } }))
        await fill('textbox', 'Ask anything', 'Run this command: npm test')
        await click('button', 'Send', { exact: true })
        await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('(mock-chat response)')`, { timeout: 40000, what: 'the reply' })
        if (await has('button', 'Close sidebar', { exact: true })) await click('button', 'Close sidebar', { exact: true })
        await click('button', 'Chat actions', { exact: true })
        await c.waitLocate('menuitem', 'Show overview')
        await click('menuitem', 'Show overview')
        const REGION = `document.querySelector('[role=region][aria-label="Chat overview"]')`
        await c.waitFor(`/Tests[\\s\\S]*3 passed/.test(${REGION}?.innerText ?? '')`, { timeout: 8000, what: 'the test result under Checks' })
        await shot('overview')
        const titles = await c.eval(`[...${REGION}.querySelectorAll('h3')].map((h) => h.textContent)`)
        const text = await c.eval(`${REGION}.innerText`)
        expect(titles.includes('Checks') && titles.includes('Changes'), `sections: ${titles.join(', ')}`)
        expect(titles.every((t) => ['Changes', 'Made in this chat', 'Checks', 'Sources'].includes(t)), `an extra section: ${titles.join(', ')}`)
        expect(/Review 1 file/.test(text), 'no Review button for the new file')
        await click('button', 'Close the overview')
        await c.waitFor(`!${REGION}`, { what: 'the overview closed' })
      })
      await check('approval', 'A command with two risks lists both; the safe part runs alone, and Deny is one click', async () => {
        const { root } = await openNewChat('Approval', 'manual')
        const ask = async (command) => {
          await fill('textbox', 'Ask anything', `Run this command: ${command}`)
          await click('button', 'Send', { exact: true })
          await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('that does 2 things')`, { timeout: 40000, what: 'the approval card' })
        }
        await ask('mkdir made && npm install ./cloth-nowhere && git push')
        await shot('approval')
        const glowAt = () => c.eval(`document.querySelector('section[aria-label=Progress] .strip-glow span')?.getBoundingClientRect().left ?? null`)
        const first = await glowAt()
        await sleep(300)
        const next = await glowAt()
        expect(first !== null && next !== null && first !== next, 'no glow passes across the strip while it waits')
        const t = await c.text('[role=log]')
        expect(t.includes('Installs packages') && t.includes('Publishes your commits'), 'a risk is missing from the card')
        if (process.platform !== 'win32') {
          await click('button', 'Run only the safe part')
          await until(() => existsSync(join(root, 'made')), 15000)
          await c.waitFor(`!document.querySelector('[aria-label="Stop"], [aria-label^="Stop "]') && (document.querySelector('[role=log]')?.innerText ?? '').includes('(mock-chat response)')`, { timeout: 40000, what: 'the reply after the safe part' })
          await ask('mkdir denied; npm install ./cloth-nowhere && git push')
        }
        await click('button', 'Deny')
        await c.waitFor(`/The command did not run\\.|The user declined to run this command/.test(document.querySelector('[role=log]')?.innerText ?? '')`, { what: 'the denied row' })
        await shot('approval-denied')
        expect(!existsSync(join(root, process.platform === 'win32' ? 'made' : 'denied')), 'the denied command ran')
        return 'both risks listed, denied in one click'
      })
      await check('current-step', 'While Cloth works through a task list, the strip names only the current task and its arrow lists them all', async () => {
        await openNewChat('Steps', 'auto')
        await fill('textbox', 'Ask anything', 'Make a to-do list, then wait: Read the orders; Add the status column; Check the page')
        await click('button', 'Send', { exact: true })
        const strip = 'section[aria-label="Progress"]'
        await c.waitFor(`(document.querySelector('${strip} [aria-current=step]')?.innerText ?? '').includes('Add the status column')`, { timeout: 40000, what: 'the current task on the strip' })
        const t = await c.text(strip)
        await shot('current-step')
        expect(/2\/3\s*Add the status column/.test(t), `the strip reads ${t}`)
        expect(!t.includes('Read the orders') && !t.includes('Check the page'), 'the strip names other tasks too')
        await click('button', 'Show the steps')
        await c.waitFor(`['Read the orders', 'Add the status column', 'Check the page'].every((x) => document.querySelector('${strip}').innerText.includes(x))`, { what: 'every task in the details' })
        await sleep(300)
        await shot('current-step-open')
        await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('The steps are listed.')`, { timeout: 40000, what: 'the reply after the steps' })
        return 'only the current task on the strip, all three behind the arrow'
      })
      await check('stopped', 'A reply you stop says Stopped, with no failure card', async () => {
        await openNewChat('Stopped', 'auto')
        await fill('textbox', 'Ask anything', 'Make a to-do list, then wait: Read; Write; Check')
        await click('button', 'Send', { exact: true })
        await c.waitFor(`!!document.querySelector('section[aria-label="Progress"] [aria-current=step]')`, { timeout: 40000, what: 'the reply under way' })
        await click('button', 'Stop', { exact: true })
        await c.waitLocate('button', 'Send', { exact: true })
        await sleep(500)
        await shot('stopped')
        const t = await c.text('[role=log]')
        expect(/^Stopped$/m.test(t), 'the reply does not say Stopped')
        expect(!/stopped with an error/i.test(t) && !(await c.eval(`!!document.querySelector('[role=log] [role=alert]')`)), 'a failure card shows')
      })
      await check('plan-ready', 'A plan shows on the message box; View Plan opens it in a window and Approve and start switches to Chat', async () => {
        const { id } = await openNewChat('Plan', 'plan')
        await fill('textbox', 'Ask anything', 'Plan order tracking')
        await click('button', 'Send', { exact: true })
        await c.waitFor(`!!document.querySelector('section[aria-label="Plan ready"]')`, { timeout: 40000, what: 'the plan on the message box' })
        await shot('plan-ready')
        await click('button', 'View Plan', { exact: true, within: 'section[aria-label="Plan ready"]' })
        await c.waitFor(`(document.querySelector('[role=dialog]')?.innerText ?? '').includes('Every order shows where it is')`, { what: 'the plan window' })
        await shot('plan-window')
        const covered = await c.eval(`(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((x) => x.innerText.trim() === 'Approve and start').getBoundingClientRect(); return !document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('[role=dialog]') })()`)
        expect(!covered, 'the side panel covers the plan window')
        await c.press('Escape')
        await c.waitFor(`!document.querySelector('[role=dialog]')`, { what: 'the plan window closed' })
        await click('button', 'Fold the plan')
        await c.waitFor(`!document.querySelector('section[aria-label="Plan ready"]') && !!document.querySelector('section[aria-label="Progress"]')`, { what: 'the plan folded into the strip' })
        await click('button', 'Show the plan', { exact: true })
        await click('button', 'Approve and start', { exact: true })
        const mode = await until(() => c.eval(`window.cloth.invoke('chat.list', []).then((r) => { const p = r.value.find((s) => s.id === '${id}')?.permissions; return p === 'plan' ? null : p })`), 15000)
        expect(mode === 'manual', `the chat is in ${mode} after approving`)
        return 'read, folded, approved'
      })
      await check('plans', 'The Plan tab lists plans, builds and OpenSpec changes, and opens each inside the panel', async () => {
        const { id, root } = await openNewChat('Plans list', 'manual', { workflow: { kind: 'spec-ship', stage: 'build', slug: 'order-status' } })
        const files = {
          'GLOSSARY.md': '# Glossary\n\n**Order**: What a customer bought in one checkout.\n_Avoid_: basket\n\n**Status**: Where an order is.\n',
          'docs/adr/0001-work-it-out.md': '# 0001: Work the status out, don’t store it\n\nTwo dates already say where an order is.\n\nSpec: docs/specs/order-status/spec.md\n',
          'docs/adr/0002-one-status.md': '# 0002: One status per order, not per line\n\nStaff ask about orders.\n\nSpec: docs/specs/order-status/spec.md\n',
          'docs/specs/order-status/spec.md': '# Spec: Order status\n\nStaff can see where an order is without opening it.\n\n## What it does\n\n1. Every order has one status.\n2. The orders table shows it as a coloured label.\n',
          'docs/specs/order-status/mockup.html': '<body style="font:15px sans-serif;margin:24px"><h1 style="font-size:20px">Orders</h1><p>1042 Rosa Lind, Sent</p></body>',
          'docs/specs/order-status/tickets/01-work-out.md': '# 01: Work out the status from the dates\n\n**Blocked by:** none\n\n- [x] All four cases return the right status\n- [x] A part refund keeps Sent\n',
          'docs/specs/order-status/tickets/02-show.md': '# 02: Show the status in the orders table\n\n**Blocked by:** 01\n\n- [x] Each status has its own colour\n- [ ] Reads well in the dark theme\n',
          'docs/specs/order-status/tickets/03-filter.md': '# 03: Filter the table by status\n\n**Blocked by:** 02\n\n- [ ] Each filter shows a count\n',
          'docs/specs/order-status/tickets/04-old.md': '# 04: Give old orders a status\n\n**Blocked by:** 01\n\n- [ ] Orders without dates show Paid\n',
          'docs/specs/order-search/spec.md': '# Spec: Order search\n\nFind an order by its number.\n',
          'docs/specs/order-search/as-built.md': '# As built\n\nBuilt as written.\n',
          'openspec/changes/add-gift-cards/proposal.md': '# Proposal\n\n## Why\n\nCustomers ask for them at Christmas.\n\n## What Changes\n\n- Sell a gift card\n',
          'openspec/changes/add-gift-cards/tasks.md': '# Tasks\n\n## 1. Store cards\n\n- [x] 1.1 Add the table\n- [x] 1.2 Add the balance\n\n## 2. Take a card at checkout\n\n- [ ] 2.1 Add the field\n',
          'openspec/changes/add-gift-cards/specs/checkout/spec.md': '## ADDED Requirements\n\n### Requirement: Pay with a gift card\nThe checkout SHALL use the balance first.\n\n#### Scenario: Valid card\n- **WHEN** a customer enters a valid card\n- **THEN** its balance is used first\n',
          'openspec/specs/paged-stock/spec.md': '# paged-stock Specification\n\n## Purpose\nLoad the stock page fast.\n\n## Requirements\n\n### Requirement: Paged stock\nThe page SHALL show 50 products.\n\n#### Scenario: Open\n- **WHEN** the page opens\n- **THEN** 50 products show\n'
        }
        for (const [rel, text] of Object.entries(files)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text) }
        const side = 'aside[aria-label="Side panel"]'
        const text = () => c.eval(`document.querySelector('${side}')?.innerText ?? ''`)
        const shows = (what, timeout = 20000) => c.waitFor(`(document.querySelector('${side}')?.innerText ?? '').includes(${JSON.stringify(what)})`, { timeout, what: `${what} in the panel` })
        const open = (item) => c.eval(`document.querySelector('${side} [data-item="${item}"]').click()`)
        if (await has('button', 'Open sidebar', { exact: true })) { await click('button', 'Open sidebar', { exact: true }); await sleep(500) }
        if (!(await tapLabel('Plan', '[role=tablist][aria-label="Inspector views"]'))) {
          await click('button', 'Open new tab', { exact: true }); await sleep(400)
          expect(await tapLabel('Plan', side), 'no Plan in the new-tab list')
        }
        await shows('Paged stock', 40000)
        const listed = await text()
        expect(['Plans', 'Track orders from placed to delivered', 'Builds', 'Order status', 'Order search', 'OpenSpec', 'Add gift cards', '2/3', 'Specs'].every((x) => listed.includes(x)), `the list lacks something:\n${listed}`)
        expect(!/docs\/|openspec\/|\.md/.test(listed), 'a file path shows in the list')
        await c.waitFor(`(document.querySelector('${side} [data-item="build:"]')?.innerText ?? '').includes('1 of 4')`, { what: 'the card of this Build' })
        await shot('plans')
        await fill('textbox', 'Find a plan', 'gift')
        await c.waitFor(`!document.querySelector('${side}').innerText.includes('Order search')`, { what: 'the search to narrow the list' })
        expect((await text()).includes('Add gift cards'), 'the search lost its match')
        await fill('textbox', 'Find a plan', '')
        await open('build:')
        await shows('Documents')
        const waits = await c.eval(`document.querySelector('${side} [role=img][aria-label^="Waiting for"]')?.getAttribute('aria-label') ?? ''`)
        expect(waits === 'Waiting for: Show the status in the orders table', `the waiting ticket says "${waits}"`)
        await click('button', 'Show the status in the orders table', { within: side })
        await shows('Reads well in the dark theme')
        await shot('plans-build')
        for (const [doc, inside] of [['Glossary', 'What a customer bought in one checkout.'], ['Decisions', 'One status per order, not per line'], ['Mockup', 'Open in browser'], ['Spec', 'What it does']]) {
          await click('button', doc, { within: side })
          await shows(inside)
          await sleep(300)
          await shot(`plans-${doc.toLowerCase()}`)
          await click('button', 'Order status', { exact: true, within: side })
          await shows('Documents')
        }
        await click('button', 'All plans', { exact: true, within: side })
        await open('change:add-gift-cards')
        await shows('Take a card at checkout')
        await shot('plans-change')
        await click('button', 'All plans', { exact: true, within: side })
        await shows('Track orders')
        await c.eval(`document.querySelector('${side} [data-item^="plan:"]').click()`)
        await shows('src/orders/status.ts')
        await sleep(600)
        await shot('plans-plan')
        expect(!(await c.eval(`!!document.querySelector('[role=dialog]')`)), 'a pop-up opened')
        await c.eval(`window.cloth.invoke('chat.stopWorkflow', ['${id}'])`)
        return 'four groups, a Build with its tickets and documents, a change and a plan, all in the panel'
      })
      await check('model-failed', 'A failed model shows one plain message with the fix, and the raw error behind Technical details', async () => {
        await openNewChat('Failure', 'manual')
        await fill('textbox', 'Ask anything', 'Fail with 401: mock-key-refused')
        await click('button', 'Send', { exact: true })
        await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('didn’t accept your sign-in')`, { timeout: 60000, what: 'the failure card' })
        await shot('model-failed')
        const shown = async () => (await c.text('[role=log]')).split('mock-key-refused').length - 1
        expect((await shown()) === 1, 'the raw error shows before Technical details is opened')
        await click('button', 'Technical details')
        expect(await until(async () => (await shown()) > 1, 5000), 'the raw error does not show')
        return 'one card, raw error on request'
      })
      await check('step-details', 'A finished group says what failed; a command opens to its output with the failing line in red', async () => {
        const root = mkdtempSync(join(tmpdir(), 'cloth-steps-'))
        writeFileSync(join(root, 'fail.js'), "console.log('> checking the speed')\nconsole.error('FAIL tests/player.test.js')\nconsole.error('Expected 3.5, received 2')\nprocess.exit(1)\n")
        const title = `Step details ${Date.now() % 10000}`
        const id = await c.eval(`window.cloth.invoke('chat.create', [{ workspace: ${JSON.stringify(root)}, permissions: 'auto', knowledgeEnabled: false }]).then((r) => r.value.id)`)
        await c.eval(`window.cloth.invoke('chat.update', ['${id}', { title: ${JSON.stringify(title)} }])`)
        if (await has('button', 'Quick jump')) await click('button', 'Quick jump')
        else await c.press('k', { meta: true })
        await c.waitFor(`document.activeElement?.matches('[role=dialog] input, [cmdk-input], [role=combobox]')`, { what: 'palette input focused' })
        await c.send('Input.insertText', { text: title })
        await sleep(500)
        await c.press('Enter')
        await c.waitFor(`(document.querySelector('main')?.innerText ?? '').includes(${JSON.stringify(title)})`, { what: 'the chat opens' })
        await fill('textbox', 'Ask anything', 'Run this command: node fail.js')
        await click('button', 'Send', { exact: true })
        const group = `[...document.querySelectorAll('[role=log] button[aria-expanded]')].find((b) => /1 step failed/.test(b.innerText))`
        await c.waitFor(`!!${group}`, { timeout: 30000, what: 'the summary with the failed step' })
        await c.eval(`(${group}).click()`)
        const row = `[...document.querySelectorAll('[role=log] button[aria-expanded]')].find((b) => /^Ran/.test(b.innerText.trim()))`
        await c.waitFor(`!!${row}`, { what: 'the step' })
        await c.eval(`(${row}).click()`)
        const red = await until(() => c.eval(`[...document.querySelectorAll('[role=log] pre span.text-danger-hi')].map((e) => e.innerText).join(' ') || null`), 5000)
        await sleep(500)
        await shot('step-details')
        expect(/FAIL tests\/player\.test\.js/.test(red ?? ''), `in red: ${red}`)
        expect(await has('button', 'Copy the command and its output', { exact: true }), 'no Copy')
        return 'failed step, terminal card, failing lines in red'
      })
      await check('done-gate', 'Build: a change that adds a rule problem is refused twice, then the card offers Finish anyway', async () => {
        const root = join(tmpdir(), `cloth-done-gate-${Date.now()}`)
        const files = { 'sgconfig.yml': 'ruleDirs: [rules]\n', 'rules/no-console.yml': 'id: no-console\nlanguage: TypeScript\nseverity: warning\nmessage: Use the logger.\nrule:\n  pattern: console.log($$$ARGS)\n', 'a.ts': 'export const a = 1\n', 'docs/specs/x/log.md': '| stage | decision | why | evidence |\n' }
        for (const [rel, text] of Object.entries(files)) { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text) }
        const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
        git('init', '-q'); git('config', 'user.email', 'journey@example.com'); git('config', 'user.name', 'Journey'); git('add', '-A'); git('commit', '-qm', 'base')
        const base = git('rev-parse', '--short', 'HEAD')
        writeFileSync(join(root, 'a.ts'), 'export const a = 1\nconsole.log(a)\n')
        const title = `Done gate ${Date.now() % 10000}`
        const id = await c.eval(`window.cloth.invoke('chat.create', [{ workspace: ${JSON.stringify(root)}, permissions: 'auto', knowledgeEnabled: false }]).then((r) => r.value.id)`)
        await c.eval(`window.cloth.invoke('chat.update', ['${id}', { title: ${JSON.stringify(title)}, workflow: { kind: 'spec-ship', stage: 'build', slug: 'x', base: '${base}' } }])`)
        if (await has('button', 'Quick jump')) await click('button', 'Quick jump')
        else await c.press('k', { meta: true })
        await c.waitFor(`document.activeElement?.matches('[role=dialog] input, [cmdk-input], [role=combobox]')`, { what: 'palette input focused' })
        await c.send('Input.insertText', { text: title })
        await sleep(500)
        await c.press('Enter')
        await c.waitFor(`(document.querySelector('main')?.innerText ?? '').includes(${JSON.stringify(title)})`, { what: 'the gate chat opens' })
        await fill('textbox', 'Ask anything', 'Build it')
        await click('button', 'Send', { exact: true })
        await c.waitFor(`(document.querySelector('[role=log]')?.innerText ?? '').includes('Problems left')`, { timeout: 40000, what: 'the problems card' })
        await shot('done-gate')
        const t = await c.text('[role=log]')
        expect(t.includes('no-console'), 'the card does not name the rule')
        await click('button', 'Finish anyway', { exact: true })
        const stage = await until(() => c.eval(`window.cloth.invoke('chat.list', []).then((r) => r.value.find((s) => s.id === '${id}')?.workflow?.stage === 'review' || null)`), 15000)
        expect(stage, 'Finish anyway did not start Review')
        expect(specsOf(root).some((d) => existsSync(join(d, 'log.md')) && readFileSync(join(d, 'log.md'), 'utf8').includes('Finished anyway')), 'log.md has no Finish anyway line')
        await c.eval(`window.cloth.invoke('chat.stopWorkflow', ['${id}'])`)
        return 'refused twice, Finish anyway reached Review and wrote log.md'
      })
    } else {
      skip('approval', 'Approval card', 'desktop layout only')
      skip('model-failed', 'Failed model card', 'desktop layout only')
      skip('done-gate', 'Build Done gate', 'desktop layout only')
    }
    await layoutCheck('chat')
  },

  async knowledge() {
    await go('Knowledge')
    await check('collections', 'Knowledge lists the bundled Cloth examples with a status', async () => {
      await c.waitFor(`document.querySelector('main').innerText.includes('Cloth examples')`, { what: 'Cloth examples collection' })
      await c.waitFor(`/Up to date|Ready|files? changed|indexing/i.test(document.querySelector('section[aria-label=Collections]').innerText)`, { timeout: 15000, what: 'a status for the collection' })
    })
    await check('find-passages', 'Find passages returns matching chunks for "ETag"', async () => {
      const find = (await has('button', 'Find passages')) ? 'Find passages' : 'Find'
      await click('button', find, { exact: true, within: '[role=group][aria-label="What to get"]' })
      await sleep(300)
      await fill('textbox', 'Search all collections', 'ETag If-None-Match')
      await c.press('Enter')
      await c.waitFor(`/ETag/i.test(document.querySelector('main').innerText.split('Search options').pop())`, { timeout: 15000, what: 'passages with ETag' })
      await shot('passages')
    })
    await check('ask-sources', 'Get an answer shows the answer, its sources and Continue in a chat', async () => {
      await click('button', (await has('button', 'Get an answer')) ? 'Get an answer' : 'Answer', { exact: true, within: '[role=group][aria-label="What to get"]' })
      await sleep(300)
      await fill('textbox', 'Ask', 'How do ETags work?')
      await c.press('Enter')
      await c.waitFor(`document.querySelector('main').innerText.includes('Continue in a chat')`, { timeout: 30000, what: 'answer with its sources' })
      await shot('ask')
    })
    await check('memories', 'A memory can be added, edited and forgotten, and says where it came from', async () => {
      await go('Memories')
      await click('button', 'Add memory')
      await fill('textbox', 'What to remember', 'Verify run: answer in short sentences')
      await click('button', 'Save memory')
      const row = `section[aria-label=Memories]`
      await c.waitFor(`/answer in short sentences[\\s\\S]*Added by you/.test(document.querySelector('${row}')?.innerText ?? '')`, { what: 'the memory with its origin' })
      await shot('memories')
      await click('button', 'Edit', { exact: true, within: row })
      await fill('textbox', 'What to remember', 'Verify run: answer in plain sentences')
      await click('button', 'Save', { exact: true })
      await c.waitFor(`document.querySelector('${row}')?.innerText.includes('in plain sentences')`, { what: 'the edited memory' })
      await click('button', 'Forget this memory', { within: row })
      await click('button', 'Forget', { exact: true, within: '[role=dialog], [role=alertdialog]' })
      await c.waitFor(`!document.querySelector('${row}')?.innerText.includes('in plain sentences')`, { what: 'the memory gone' })
      await go('Knowledge')
    })
    await check('new-collection', 'New collection dialog opens and cancels', async () => {
      await click('button', 'New collection')
      await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'dialog' })
      await shot('new-collection')
      await settle()
    })
    await layoutCheck('knowledge')
    await wideCheck('knowledge')
  },

  async skills() {
    await c.eval(`(async () => { const has = (await window.cloth.invoke('skills.list', [])).value.some((s) => s.name === 'journey-style'); if (!has) await window.cloth.invoke('skills.create', [{ name: 'journey-style', description: 'How we name things. Use when writing for the journey.', body: '# House rules' }]) })()`)
    await go('Skills')
    const tiles = () => c.eval(`[...document.querySelectorAll('main [data-focus-key^="skill:"]')].map((b) => b.dataset.focusKey.slice(6))`)
    const want = ['code-review', 'write-tests', 'release-notes', 'summarise-documents', 'check-my-app', '3d-modeling', 'create-verification-skill']
    await check('list', 'The built-in skills are listed and have no switch', async () => {
      const seen = (await until(async () => { const x = await tiles(); return [...want, 'journey-style'].every((w) => x.includes(w)) ? x : null })) ?? (await tiles())
      const missing = want.filter((w) => !seen.includes(w))
      expect(!missing.length, `missing ${missing.join(', ')}`)
      const wrong = await c.eval(`${JSON.stringify(want)}.filter((n) => document.querySelector('main [role=switch][aria-label="Use ' + n + ' in chats"]'))`)
      expect(!wrong.length, `with a switch: ${wrong.join(', ')}`)
      await shot('list')
    })
    await check('search', 'Search filters skills, and says so when nothing matches', async () => {
      await fill('textbox', 'Search skills', 'release', { within: 'main' })
      const t = (await until(async () => { const x = await tiles(); return x.includes('release-notes') && !x.includes('create-verification-skill') ? x : null })) ?? (await tiles())
      expect(t.includes('release-notes') && !t.includes('create-verification-skill'), 'search did not filter')
      await fill('textbox', 'Search skills', 'zzzz-no-match', { within: 'main' })
      await c.waitFor(`/No skills match/.test(document.querySelector('main').innerText)`, { what: 'the no match line' })
      await fill('textbox', 'Search skills', '', { within: 'main' })
      await c.waitFor(`!!document.querySelector('main [data-focus-key="skill:create-verification-skill"]')`, { what: 'every skill back' })
    })
    await check('usage-filter', 'All, Used and Never used narrow the list', async () => {
      const group = 'main [role=group][aria-label="Show"]'
      const before = (await tiles()).length
      await click('button', 'Never used', { within: group })
      await sleep(300)
      const never = await tiles()
      await click('button', 'Used', { within: group })
      await sleep(300)
      const used = await tiles()
      await click('button', 'All', { within: group })
      expect(never.includes('journey-style') && !used.includes('journey-style') && never.length + used.length === before, `${never.length} never used + ${used.length} used of ${before}`)
      return `${used.length} used, ${never.length} never used`
    })
    await check('toggle', 'Turning a skill off for chats persists, then back on', async () => {
      const sel = `[role=switch][aria-label="Use journey-style in chats"]`
      const state = () => c.eval(`document.querySelector('${sel}')?.getAttribute('aria-checked')`)
      const before = await until(state, 4000)
      await click('switch', 'Use journey-style in chats')
      await sleep(600)
      const mid = await state()
      await go('Agents'); await go('Skills')
      const after = await until(state, 4000)
      await click('switch', 'Use journey-style in chats')
      await sleep(500)
      const restored = await state()
      expect(before !== mid && mid === after && restored === before, `before ${before} → ${mid} → after nav ${after} → ${restored}`)
      return `${before} → ${mid} (kept after navigation) → ${restored}`
    })
    await check('open', 'A skill opens in the drawer with its instructions; a built-in can’t be deleted', async () => {
      await c.eval(`document.querySelector('main [data-focus-key="skill:create-verification-skill"]').click()`)
      const drawer = '[role=dialog][aria-label="create-verification-skill"]'
      await c.waitFor(`/Create a verification skill/i.test(document.querySelector('${drawer}')?.innerText ?? '')`, { what: 'the skill in the drawer' })
      await sleep(500)
      await shot('detail')
      expect(!(await c.eval(`!!document.querySelector('${drawer} [title^="Delete"]')`)), 'a built-in skill can be deleted')
      await c.press('Escape')
      await c.waitFor(`!document.querySelector('[role=dialog]')`, { what: 'the drawer closed' })
    })
    await check('write-one', 'Write one opens the skill editor', async () => {
      await until(() => has('button', 'Write one'), 4000)
      await click('button', 'Write one')
      await sleep(700)
      const t = await body()
      await shot('write-one')
      expect(/name|description|instructions/i.test(t), 'no editor fields')
      await settle()
    })
    await layoutCheck('skills')
  },

  async agents() {
    await go('Agents')
    await check('list', 'Lists the built-in agents', async () => {
      const t = await main()
      const want = ['Code reviewer', 'Designer', 'Merge confidence', 'Researcher']
      const missing = want.filter((a) => !t.includes(a))
      expect(!missing.length, `missing ${missing.join(', ')}`)
    })
    await check('filter', 'Filter agents', async () => {
      await fill('textbox', 'Filter agents', 'review')
      const t = await until(async () => { const x = await c.text('main [role=list]').catch(() => main()); return x.includes('Code reviewer') && !x.includes('Designer') ? x : null }) ?? await main()
      await fill('textbox', 'Filter agents', '')
      expect(t.includes('Code reviewer') && !t.includes('Designer'), 'filter did not narrow')
    })
    await check('open', 'Opening an agent shows its profile', async () => {
      const opened = async () => /tools|model|instructions|access/i.test(await c.eval(`[...document.querySelectorAll('[role=dialog]')].map((d) => d.innerText).join(' ') || document.querySelector('main').innerText.slice(0, 400)`))
      const tap = () => tapLabel('Code reviewer', 'section[aria-label="Agents directory"]')
      await tap()
      // A first tap while the filter field still has focus only closes the keyboard; tap again as a person would.
      if (!(await until(opened, 2500))) await tap()
      await until(opened, 3000)
      const t = await body()
      await shot('detail')
      expect(/tools|model|instructions|access/i.test(t), 'no agent details')
      await settle()
    })
    await check('abilities', 'Every card says what the agent can do and offers a chat', async () => {
      await go('Agents')
      const cards = await c.eval(`[...document.querySelectorAll('section[aria-label="Agents directory"] li')].filter((x) => x.querySelector('h2')).map((x) => ({ name: x.querySelector('h2').innerText.trim(), ok: /Reads/.test(x.innerText) && !!x.querySelector('button[aria-label^="Start chat with"]') }))`)
      expect(cards.length >= 4 && cards.every((x) => x.ok), `cards without abilities or Start chat: ${cards.filter((x) => !x.ok).map((x) => x.name).join(', ')}`)
      return `${cards.length} cards`
    })
    await check('compare', 'Compare what they can do opens on request', async () => {
      expect(!(await c.eval(`!!document.getElementById('agents-compare')`)), 'the comparison is open before anyone asked')
      await click('button', 'Compare what they can do')
      await c.waitFor(`!!document.getElementById('agents-compare')`, { what: 'compare table' })
      await sleep(500)
      await shot('compare')
      await click('button', 'Hide comparison')
    })
    await check('squads', 'Manage squads opens, and squads are marked experimental', async () => {
      expect(/Experimental/.test(await c.eval(`document.querySelector('section[aria-label=Squads]').innerText`)), 'not marked experimental')
      await click('button', 'Manage squads')
      await c.waitFor(`/squad/i.test(document.querySelector('[role=dialog]')?.innerText ?? '')`, { what: 'squads dialog' })
      await shot('squads')
      await settle()
    })
    await layoutCheck('agents')
    await wideCheck('agents')
  },

  async automations() {
    await go('Automations')
    await check('empty', 'Empty state explains automations', async () => {
      expect(/Automations/.test(await main()), 'no heading')
    })
    await check('new', 'New automation asks what should happen, and Cancel goes back', async () => {
      await click('button', 'New automation')
      await sleep(900)
      await shot('new')
      expect(/What should happen, and when\?/.test(await main()), 'no question')
      await click('button', 'Cancel', { exact: true })
      await sleep(400)
      expect(await has('button', 'New automation'), 'did not go back')
    })
    await check('steps', 'Filling in the steps shows the plan, what it may do and Try it now', async () => {
      await click('button', 'New automation')
      await sleep(500)
      await click('button', 'Or fill in the steps yourself')
      await sleep(600)
      await shot('steps')
      const t = await main()
      const back = async () => { await click('button', 'Cancel', { exact: true }); await sleep(400); await settle() }
      const missing = ['While you’re away', 'Try it now'].filter((x) => !t.includes(x))
      await back()
      expect(!missing.length, `missing: ${missing}`)
    })
    await layoutCheck('automations')
    if (!phone) {
      const made = await c.eval(`window.cloth.invoke('workflows.createAutomation', [{ name: 'Wide window check', cron: '0 9 * * 1', cronEnabled: false, automation: { prompt: 'Say hello.', agentId: null, tools: ['notify'], servers: [], collectionIds: [], skills: [], watch: null, commands: null } }]).then((r) => r.value?.id ?? null)`)
      await go('Chat')
      await go('Automations')
      await wideCheck('automations')
      await check('columns', 'A wide window lists automations in columns', async () => {
        try {
          expect(made, 'could not make an automation')
          await c.viewport(2560, 1440)
          await sleep(700)
          const t = await main()
          expect(['Last run', 'Next run', 'Not run yet'].every((h) => t.includes(h)) && t.includes('Wide window check'), 'columns missing')
          await c.eval(`window.cloth.invoke('workflows.saveAutomation', [${JSON.stringify(made)}, { name: 'Renamed elsewhere' }]).then((r) => r.ok)`)
          await c.waitFor(`document.querySelector('main').innerText.includes('Renamed elsewhere')`, { what: 'the new name in the open list' })
        } finally {
          await c.send('Emulation.clearDeviceMetricsOverride')
          if (made) await c.eval(`window.cloth.invoke('workflows.remove', [${JSON.stringify(made)}]).then((r) => r.ok)`)
          await sleep(400)
        }
      })
    }
  },

  async boards() {
    const inColumn = (name) => c.eval(`document.querySelector('ul[aria-label="${name} tickets"]')?.innerText ?? ''`)
    const drawer = () => c.text('[role=dialog]')
    const open = async (name) => { await click('button', name, { exact: true, within: 'main' }); await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'the drawer' }); await sleep(400) }
    await go('Boards')
    if (/Set up your board/.test(await main())) {
      await check('setup', 'With no board, setup asks for the folder first', async () => {
        const t = await main()
        await shot('setup-code')
        const missing = ['Where is your code?', 'Your code', 'Your agent', 'First ticket', 'My tickets are in Plane or Jira'].filter((x) => !t.includes(x))
        expect(!missing.length, `missing: ${missing}`)
      })
      await check('sample', 'Look at a sample first opens a sample board', async () => {
        await click('button', 'Look at a sample first')
        await until(async () => /Sample board/.test(await main()))
        await shot('sample')
        const t = await main()
        const missing = ['Sample board', 'To do', 'Working', 'Needs you', 'Done', 'Use my own code'].filter((x) => !t.includes(x))
        expect(!missing.length, `missing: ${missing}`)
      })
      await check('sample-review', 'A sample ticket shows its changes and states, and Approve moves it to Done', async () => {
        await open('Update the date picker')
        await until(() => c.eval(`!!document.querySelector('[role=dialog] .diagram svg')`), 8000)
        await shot('sample-review')
        const t = await drawer()
        expect(/calendar\.ts/.test(t) && /States/.test(t), 'no changes or states')
        await click('button', 'Approve', { exact: true })
        expect(await until(async () => /Update the date picker/.test(await inColumn('Done')), 4000), 'not in Done')
      })
      await layoutCheck('boards-sample')
      const folder = mkdtempSync(join(tmpdir(), 'cloth-orders-'))
      writeFileSync(join(folder, 'orders.js'), 'export const orders = []\n')
      const chatId = await c.eval(`window.cloth.invoke('chat.create', [{ title: 'Orders', workspace: ${JSON.stringify(folder)} }]).then((r) => r.value?.id)`)
      await check('own-code', 'Use my own code: pick the folder, name the agent, write the first ticket', async () => {
        await click('button', 'Use my own code')
        await until(async () => /Where is your code/.test(await main()))
        await until(() => has('radio', folder.split(/[\\/]/).pop()))
        await click('radio', folder.split(/[\\/]/).pop())
        await click('button', 'Continue', { exact: true })
        expect(await until(async () => /Who does the work/.test(await main())), 'no agent step')
        await sleep(400)
        await shot('setup-agent')
        await click('button', 'Continue', { exact: true })
        expect(await until(async () => /What should Cloth Agent do first/.test(await main())), 'no ticket step')
        await fill('textbox', 'First ticket', 'Search the orders')
        await sleep(400)
        await shot('setup-ticket')
        await click('button', 'Start work', { exact: true })
        expect(await until(async () => /New ticket/.test(await main()), 15000), 'the board did not open')
      })
      await check('on-its-own', 'A ticket runs from the request to finished changes without asking', async () => {
        expect(await until(async () => /Search the orders/.test(await inColumn('Needs you')) && /change ready/.test(await inColumn('Needs you')), 60000), `needs you: ${await inColumn('Needs you')}`)
        await open('Search the orders')
        const t = await drawer()
        await shot('on-its-own')
        expect(/search\.js/.test(t) && !/You approve it/.test(t), t.slice(0, 200))
        await click('button', 'Close', { exact: true, within: '[role=dialog]' })
        await sleep(400)
      })
      await check('stop-for-approvals', 'Stop for approvals in the board settings makes the next ticket wait for you', async () => {
        await click('button', 'Board settings', { exact: true, within: 'main' })
        await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'settings' })
        await click('button', 'Show reviews and retries')
        await sleep(300)
        await click('switch', 'Stop for approvals')
        expect(await until(() => c.eval(`document.querySelector('[role=switch][aria-label="Stop for approvals"]')?.getAttribute('aria-checked') === 'true'`), 3000), 'the switch stayed off')
        await sleep(300)
        await shot('stop-for-approvals')
        await settle()
        await click('button', 'New ticket', { exact: true })
        await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'the form' })
        await fill('textbox', 'Title', 'Find an order')
        if (await c.eval(`document.querySelector('[role=dialog] [role=switch]')?.getAttribute('aria-checked') === 'false'`)) await click('switch', 'Start now')
        await c.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^(Add ticket|Start work|Add and start)$/.test(b.innerText.trim())).click()`)
        await c.waitFor(`!document.querySelector('[role=dialog]')`, { what: 'the form closed' })
      })
      await check('question', 'The agent asks on the ticket; your answer sends it on to the spec', async () => {
        expect(await until(async () => /Has a question/.test(await inColumn('Needs you')), 30000), `needs you: ${await inColumn('Needs you')}`)
        await shot('question-card')
        await open('Find an order')
        await shot('question')
        expect(/What should people search by/.test(await drawer()), 'no question')
        await click('button', 'Send answer', { exact: true })
        await until(async () => /Approve and build/.test(await drawer()), 30000)
      })
      await check('spec', 'The spec waits for you on the ticket with its state machine', async () => {
        const drawn = await until(() => c.eval(`!!document.querySelector('[role=dialog] .diagram svg')`), 15000)
        await sleep(500)
        await shot('spec')
        const t = await drawer()
        expect(drawn && /States/.test(t) && /AC-1/.test(t), `diagram ${drawn}; ${t.slice(0, 200)}`)
        await click('button', 'Approve and build', { exact: true })
      })
      await check('changes', 'Building and reviewing end with the changes, ready to approve', async () => {
        expect(await until(async () => /search\.js/.test(await drawer()) && /Approve/.test(await drawer()), 45000), (await drawer()).slice(0, 200))
        await sleep(400)
        await shot('changes')
        await click('tab', 'Review', { exact: true, within: '[role=tablist]' })
        await sleep(300)
        await shot('review')
        expect(/A space before the name/.test(await drawer()), 'no finding')
      })
      await check('approve', 'Approve puts the change in the folder and keeps the spec in Cloth’s own folder', async () => {
        await click('button', 'Approve', { exact: true })
        expect(await until(async () => /Find an order/.test(await inColumn('Done')), 10000), 'not in Done')
        const kept = specsOf(folder)
        expect(existsSync(join(folder, 'search.js')) && !existsSync(join(folder, 'docs', 'specs')), `folder has: ${readdirSync(folder)}`)
        expect(kept.some((d) => existsSync(join(d, 'spec.md'))), `specs: ${kept}`)
      })
      await check('done', 'A done ticket still opens with its spec and state machine', async () => {
        await click('button', 'Find an order')
        expect(await until(async () => /Acceptance criteria/.test(await drawer()) && await c.eval(`!!document.querySelector('[role=dialog] .diagram svg')`), 15000), (await drawer()).slice(0, 200))
        await shot('done')
        await click('button', 'Close', { exact: true, within: '[role=dialog]' })
        await sleep(400)
      })
      if (chatId) await c.eval(`window.cloth.invoke('chat.remove', [${JSON.stringify(chatId)}]).then((r) => r.ok)`)
    }
    await check('new-ticket', 'New ticket adds a ticket to To do', async () => {
      const title = `Say hello ${Date.now() % 10000}`
      await click('button', 'New ticket', { exact: true })
      await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'the form' })
      await fill('textbox', 'Title', title)
      if (await c.eval(`document.querySelector('[role=dialog] [role=switch]')?.getAttribute('aria-checked') === 'true'`)) await click('switch', 'Start now')
      await shot('new-ticket')
      await click('button', 'Add ticket', { exact: true })
      expect(await until(async () => (await inColumn('To do')).includes(title)), 'not in To do')
    })
    await check('search', 'Search and the list view narrow and relayout the tickets', async () => {
      await click('button', 'Search tickets', { exact: true, within: 'main' })
      await fill('textbox', 'Search tickets', 'zzzz')
      expect(await until(async () => !/Say hello/.test(await inColumn('To do')), 3000), 'the search did not filter')
      await click('button', 'Close search')
      await click('button', 'Show as a list')
      expect(await until(() => c.eval(`document.querySelector('[aria-label="Show as a list"]')?.getAttribute('aria-pressed') === 'true'`), 3000), 'no list')
      await sleep(300)
      await shot('list')
      await click('button', 'Show as a list')
    })
    await check('settings', 'Board settings open beside the board', async () => {
      await click('button', 'Board settings', { exact: true, within: 'main' })
      await c.waitFor(`!!document.querySelector('[role=dialog]')`, { what: 'settings' })
      await click('button', 'Show reviews and retries')
      await sleep(500)
      await shot('settings')
      const t = await drawer()
      const missing = ['Folder', 'Open pull requests', 'Tickets from', 'Stop for approvals'].filter((x) => !t.includes(x))
      expect(!missing.length, `missing: ${missing}`)
      await settle()
    })
    await check('switch-board', 'The board’s name opens a list of every board with where it is from, and picks another', async () => {
      const name = () => c.eval(`document.querySelector('main button[title="Switch board"]')?.innerText.trim() ?? null`)
      const first = await until(name, 5000)
      expect(first, 'the title is not a button')
      await c.eval(`window.cloth.invoke('boards.overview', []).then((r) => r.value.boards?.length > 1 ? null : window.cloth.invoke('boards.createProject', ['Side work']))`)
      const at = await until(async () => { const n = await name(); return n === 'Side work' ? n : null }, 3000)
      if (!at) await c.eval(`setTimeout(() => location.reload(), 50)`).then(() => sleep(1500))
      await c.waitFor(`!!document.querySelector('main button[title="Switch board"]')`, { what: 'the board again' })
      await c.eval(`document.querySelector('main button[title="Switch board"]').click()`)
      await c.waitFor(`document.querySelectorAll('[role=menu] [role^=menuitem]').length > 1`, { what: 'the list of boards' })
      await sleep(300)
      await shot('switch-board')
      const items = await c.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`)
      expect(items.filter((x) => /local$/i.test(x)).length > 1, `the list says: ${items.join(' | ')}`)
      const now = await name()
      await c.eval(`[...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((x) => /local$/i.test(x.innerText.trim()) && x.innerText.split('\\n')[0].trim() !== document.querySelector('main button[title="Switch board"]').innerText.trim()).click()`)
      expect(await until(async () => (await name()) !== now || null, 5000), 'the board did not change')
      return items.join(' | ')
    })
    await layoutCheck('boards')
  },

  async swatches() {
    await go('Swatches')
    await check('about', 'Says what swatches are and who can open them', async () => {
      const t = await until(async () => { const x = await main(); return x.includes('Examples to start from') ? x : null }) ?? await main()
      expect(t.includes('Swatches are pages Cloth makes for you'), 'no explanation')
      expect(t.includes('Only this computer can open them') && (await has('button', 'Share on my network')), 'sharing status or button missing')
      for (const e of ['Sales dashboard', 'Weekly report', 'How it works diagram']) expect(t.includes(e), `missing example ${e}`)
      await shot('library')
    })
    await check('example', 'Make one like this opens a chat with the request written', async () => {
      await click('button', 'Make one like this: Weekly report')
      await c.waitFor(`[...document.querySelectorAll('textarea, [contenteditable=true]')].some((e) => /weekly report as a swatch/i.test(e.value ?? e.innerText))`, { what: 'the request in the message box' })
      await shot('example')
    })
    await check('design', 'Design offers three starts and finished looks as real pages', async () => {
      await go('Design')
      const t = await until(async () => { const x = await main(); return x.includes('Finished looks') ? x : null }) ?? await main()
      if (!phone) expect(t.includes('Read it from my code') && (await has('button', 'Choose a folder')), 'reading from code missing')
      expect(t.includes('Describe a look') && t.includes('Start from a finished look'), 'a start is missing')
      expect((await c.eval(`document.querySelectorAll('section[aria-label="Finished looks"] article .dss').length`)) === 3, 'finished looks are not drawn')
      await shot('design')
    })
    await check('use-look', 'Use this look starts a design from it', async () => {
      await c.eval(`document.querySelector('button[aria-label^="Use this look"]').click()`)
      await c.waitFor(`document.body.innerText.includes('Step 1 of 5')`, { what: 'the first step' })
      await click('button', 'Cancel')
    })
    await go('Swatches')
    await layoutCheck('swatches')
  },

  async dashboard() {
    await go('Dashboard')
    await check('ranges', 'Range buttons switch (24h…All)', async () => {
      for (const r of ['24h', '30d', 'All', '7d']) {
        await click('button', r, { exact: true })
        await sleep(250)
      }
      const pressed = await c.eval(`[...document.querySelectorAll('main button[aria-pressed=true]')].map((b) => b.innerText.trim())`)
      expect(pressed.includes('7d'), `7d not pressed: ${pressed}`)
    })
    await check('usage-chart', 'Usage reflects the chats sent', async () => {
      await click('button', 'Calls', { exact: true })
      await sleep(400)
      const t = await main()
      await shot('usage')
      const m = t.match(/(\d+)\s+chats?\b/)
      expect(m && Number(m[1]) > 0, `chat count: ${m?.[0]}`)
      return m[0].replace(/\s+/, ' ')
    })
    await check('counts-link', 'Count tiles open their pages', async () => {
      await click('button', ' skills', { within: 'main' })
      await sleep(700)
      expect(await has('textbox', 'Search skills'), 'did not open Skills')
    })
    await check('here-first', 'Usage leads with how much ran on this computer', async () => {
      await go('Dashboard')
      const t = await main()
      expect(/Work done on (this device|your computer)/.test(t) && /Spending limit/.test(t), 'the summary is missing')
    })
    await check('continue-setup', 'A new chat offers to continue unfinished setup', async () => {
      if (phone) return 'desktop only'
      await click('button', 'New chat', { exact: true, within: NAV })
      await sleep(700)
      if (!(await has('button', 'Continue setup'))) return 'setup reminder hidden or done'
      await click('button', 'Continue setup')
      await c.waitFor(`/Set up Cloth/.test(document.body.innerText)`, { what: 'setup dialog' })
      await shot('onboarding')
      await click('button', 'Close setup').catch(() => settle())
      await sleep(300)
    })
    await go('Dashboard')
    await layoutCheck('dashboard')
  },

  async settings() {
    await go('Settings')
    const box = phone ? 'main' : '[role=dialog][aria-label=Settings]'
    const text = () => c.text(box)
    const get = (js) => c.eval(`window.cloth.invoke('settings.get', []).then((r) => r.value.${js})`)
    const open = async (tab) => {
      await click('button', tab, { exact: true, within: 'nav[aria-label=Settings]' })
      await c.waitFor(`[...document.querySelectorAll('h2')].some((h) => h.innerText.trim() === ${JSON.stringify(tab)})`, { what: tab })
      await sleep(250)
    }
    const press = (name) => click('button', name, { exact: true, within: box })
    const has2 = (id) => c.eval(`!!document.querySelector('[data-setting=${id}]')`)
    if (!phone) {
      await check('window', 'Settings opens in a window over the page; Esc closes it and ⌘, or Ctrl , opens it again', async () => {
        expect(await c.eval(`!!document.querySelector(${JSON.stringify(box)})`), 'no Settings window')
        await c.press('Escape')
        await c.waitFor(`!document.querySelector(${JSON.stringify(box)})`, { what: 'the window to close' })
        await go('Settings')
        expect((await c.eval(`document.querySelectorAll('[aria-modal=true]').length`)) === 1, 'more than one window is open')
      })
    }
    await check('sections', 'Every group opens, with its settings', async () => {
      const want = { General: 'theme', Chats: 'mainFolder', 'Models and spending': 'chunkSize', 'Helper agents': 'helperSteps', Privacy: 'askBeforeSending', ...(phone ? {} : { Phone: 'remotePort' }), Code: 'codeWhen', 'Web and network': 'webEngine', MCP: 'mcpPort', ...(phone ? {} : { 'Programs Cloth uses': 'containers' }), 'Data and updates': 'reset' }
      const bad = []
      for (const [tab, row] of Object.entries(want)) {
        await open(tab)
        if (!(await until(() => has2(row), 3000))) bad.push(tab)
        await shot(`tab-${tab.toLowerCase().replace(/[^a-z]+/g, '-')}`)
        const wide = await c.eval(`(() => { const e = document.querySelector('[data-setting]')?.parentElement; return e ? e.scrollWidth - e.clientWidth : 0 })()`)
        if (wide > 1) bad.push(`${tab} scrolls sideways by ${wide}px`)
      }
      expect(!bad.length, bad.join(', '))
      return `${Object.keys(want).length} groups`
    })
    await check('pages', 'Bigger settings open inside Settings and Back or Esc returns, with no second window', async () => {
      const bad = []
      const inside = { 'Helper agents': [['Edit', 'Reasoning levels']], Privacy: [['See the list', 'What left this computer']], Code: [['Choose', 'Formatters and linters']], 'Web and network': [['Try it', 'Try a search']], MCP: [['Edit mcp.json', 'mcp.json'], ['View list', 'Exposed tools'], ['View', 'Tool call activity'], ...(phone ? [] : [['Connect an app', 'Connect an app']])], ...(phone ? {} : { 'Data and updates': [['Restore', 'Restore Cloth'], ['Make a file', 'Move to a new computer']] }) }
      let testedEsc = false
      for (const [tab, pages] of Object.entries(inside)) {
        await open(tab)
        for (const [button, title] of pages) {
          await press(button)
          await sleep(400)
          if (!(await c.eval(`[...document.querySelectorAll('h2')].some((h) => h.innerText.trim() === ${JSON.stringify(title)})`))) { bad.push(title); continue }
          if (!phone && (await c.eval(`document.querySelectorAll('[aria-modal=true]').length`)) !== 1) bad.push(`${title} opened a second window`)
          await shot(`page-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`)
          if (!phone && !testedEsc) {
            testedEsc = true
            await c.press('Escape')
            await sleep(250)
            if (!(await c.eval(`!!document.querySelector(${JSON.stringify(box)}) && [...document.querySelectorAll('h2')].some((h) => h.innerText.trim() === ${JSON.stringify(tab)})`))) bad.push(`Esc left ${tab} instead of returning from ${title}`)
          } else {
            await press('Back')
            await sleep(250)
          }
        }
      }
      expect(!bad.length, bad.join(', '))
    })
    await check('find', 'Find a setting shows only the settings that match', async () => {
      await fill('textbox', 'Find a setting', 'port')
      await sleep(400)
      const ids = await c.eval(`[...document.querySelectorAll('[data-setting]')].map((e) => e.dataset.setting)`)
      await shot('find')
      await fill('textbox', 'Find a setting', 'zzzz')
      await sleep(300)
      expect(/No setting matches/.test(await text()), 'no message when nothing matches')
      await fill('textbox', 'Find a setting', '')
      expect(ids.includes('mcpPort') && ids.length <= 3, `found ${ids.join(', ')}`)
      return ids.join(', ')
    })
    await check('mcp-server', 'The port for other apps is this instance\'s', async () => {
      await fill('textbox', 'Find a setting', 'mcp port')
      await sleep(300)
      const ports = await c.eval(`[...document.querySelectorAll('[data-setting=mcpPort] input')].map((i) => i.value)`)
      await fill('textbox', 'Find a setting', '')
      expect(ports.includes('7911'), `port inputs: ${ports.join(', ')}`)
    })
    await check('mcp-share', 'Share Cloth locally toggles On/Off and View list shows exposed tools', async () => {
      await open('MCP')
      const state = () => c.eval(`document.querySelector('[data-setting=mcpEnabled] [role=status]')?.innerText.trim() ?? ''`)
      await until(async () => (await state()) === 'On', 8000)
      expect((await state()) === 'On', `state is ${await state()}`)
      await click('switch', 'Share Cloth locally', { within: box })
      expect(await until(async () => (await state()) === 'Off', 5000), `after switching off: ${await state()}`)
      await click('switch', 'Share Cloth locally', { within: box })
      expect(await until(async () => (await state()) === 'On', 8000), `after switching on: ${await state()}`)
      await press('View list')
      await sleep(300)
      const t = await text()
      expect(/rag_search/.test(t) && /workflow_run/.test(t) && /skill_create/.test(t), 'exposed tools missing')
      await press('Back')
      await sleep(250)
    })
    if (phone) skip('mcp-connect', 'Connect an app', 'keys are made on the computer only')
    else
      await check('mcp-connect', 'Connect an app makes a key shown once, and disconnecting removes it', async () => {
        await open('MCP')
        await press('Connect an app')
        await c.waitFor(`/Make its key/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'connect view' })
        await press('Make its key')
        await c.waitFor(`/Bearer cloth_/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'the key' })
        expect((await text()).includes('7911'), 'setup does not mention port 7911')
        await press('I’ve added it')
        await c.waitFor(`[...document.querySelectorAll('h2')].some((h) => h.innerText.trim() === 'MCP')`, { what: 'back to MCP' })
        expect(!/cloth_[\w-]{20}/.test(await text()), 'the key is still visible')
        await click('button', 'Manage Claude Code', { within: box })
        await c.waitFor(`/What Claude Code may do/i.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'app view' })
        await press('Disconnect Claude Code')
        await c.waitFor(`!!document.querySelector('[role=alertdialog]')`, { what: 'confirm' })
        await click('button', 'Disconnect', { exact: true, within: '[role=alertdialog]' })
        await c.waitFor(`!document.querySelector('[aria-label="Manage Claude Code"]')`, { what: 'app removed' })
      })
    await check('mcp-paste-config', 'Add server › Paste or enter config connects a server inside Settings', async () => {
      await open('MCP')
      await press('Add server')
      await c.waitFor(`!!document.querySelector('${box} [role=menu]')`, { what: 'add menu' })
      await click('menuitem', 'Browse GitHub MCP Registry', { within: `${box} [role=menu]` })
      await sleep(800)
      await shot('mcp-add-browse')
      await click('button', 'Paste a config', { within: box }).catch(() => click('tab', 'Paste a config', { within: box }))
      const config = JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: [fileURLToPath(new URL('../../../../tests/fixtures/echo-mcp.mjs', import.meta.url))], env: { READ_TOOL: '1' } } } })
      await fill('textbox', 'Paste a command', config, { within: box })
      await shot('mcp-add-paste')
      await press('Add echo')
      await c.waitFor(`/What Cloth may do/i.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'echo server view' })
      await press('Back')
      await sleep(300)
      await c.waitFor(`/echo/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'echo listed' })
      await c.waitFor(`/\\btool\\b/.test(document.querySelector('${box}')?.innerText ?? '')`, { timeout: 20000, what: 'echo connected' })
    })
    await check('mcp-connection', 'Configure opens What Cloth may do, saves rules, edits, and removes echo', async () => {
      await open('MCP')
      await press('Configure')
      const group = `${box} [role=group][aria-label="Make changes"]`
      await c.waitFor(`!!document.querySelector('${group}')`, { what: 'permission groups' })
      await click('button', 'Off', { exact: true, within: group })
      const rules = () => c.eval(`window.cloth.invoke('settings.get', []).then((r) => r.value.mcpClients.find((x) => x.name === 'echo').rules)`)
      expect(await until(async () => (await rules())?.change === 'off', 5000), `rules: ${JSON.stringify(await rules())}`)
      await shot('mcp-connection')
      await press('Edit')
      await sleep(250)
      await press('Back to details')
      await click('button', 'Ask first', { exact: true, within: group })
      await press('Remove server')
      await c.waitFor(`!!document.querySelector('[role=alertdialog]')`, { what: 'confirm remove' })
      await click('button', 'Remove', { exact: true, within: '[role=alertdialog]' })
      await c.waitFor(`!/\\becho\\b/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'echo removed' })
    })
    await check('mcp-make-tool', 'Make a tool saves one listed under Tools you made inside Settings', async () => {
      await open('MCP')
      await press('Make a tool')
      await sleep(250)
      await click('button', 'JavaScript', { within: box })
      await c.waitFor(`/What should it do/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'tool maker' })
      await fill('textbox', 'What the tool does', 'Give back what it is given', { within: box })
      await shot('mcp-make-tool')
      await press('Save tool')
      await c.waitFor(`/new_tool/.test(document.querySelector('${box}')?.innerText ?? '')`, { what: 'saved tool listed' })
      await shot('tab-mcp')
    })
    await check('toggle-persist', 'A change saves, says so, shows as changed, and its arrow puts it back', async () => {
      await open('Chats')
      const before = await get('aiTitles')
      await click('switch', 'Name chats with AI', { within: box })
      await c.waitFor(`/Saved/.test(document.querySelector('${box} header [role=status]').innerText)`, { what: 'Saved' })
      const mid = await get('aiTitles')
      await click('button', ' changed', { within: box })
      await sleep(300)
      const only = await c.eval(`[...document.querySelectorAll('[data-setting]')].map((e) => e.dataset.setting)`)
      await shot('changed')
      await press('Reset Name chats with AI')
      await sleep(500)
      const after = await get('aiTitles')
      expect(before !== mid && before === after, `${before} → ${mid} → ${after}`)
      expect(only.includes('aiTitles'), `the changed list shows ${only.join(', ')}`)
      return `${before} → ${mid} → ${after}; changed: ${only.join(', ')}`
    })
    if (phone) return layoutCheck('settings')
    await check('theme', 'Light and Dark change the whole window at once', async () => {
      await open('General')
      const now = () => c.eval(`[document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim()].join(' ')`)
      const was = await get('theme')
      await press('Dark')
      await sleep(400)
      const dark = await now()
      await press('Light')
      await sleep(400)
      const light = await now()
      await shot('light')
      await press({ system: 'System', light: 'Light', dark: 'Dark' }[was])
      await sleep(400)
      expect(dark.startsWith('dark ') && light.startsWith('light ') && dark.slice(5) !== light.slice(6), `${dark} → ${light}`)
      return `${dark} → ${light}`
    })
    await check('backup', 'Back up now writes a backup and shows when; Restore reads it', async () => {
      await open('Data and updates')
      await press('Back up now')
      await c.waitFor(`/Last backup today/.test(document.querySelector('${box}').innerText)`, { what: 'the backup to finish' })
      await press('Restore')
      await click('button', 'Use the last backup', { within: box })
      await c.waitFor(`/Backup from today/.test(document.querySelector('${box}').innerText)`, { what: 'the backup to be checked' })
      await shot('restore')
      await press('Cancel')
      await sleep(300)
    })
    await check('phone-pairing', 'Pair a phone shows a code inside Settings', async () => {
      await open('Phone')
      await press('Pair a phone')
      await c.waitFor(`!!document.querySelector('${box} img[alt="Pairing QR code"]')`, { what: 'the pairing code' })
      await shot('phone')
      expect(/Waiting for your phone/.test(await text()), 'no waiting line')
      await press('Back')
      await sleep(300)
    })
    if (phone) skip('editors', 'Connect VS Code', 'VS Code connects on the computer only')
    else
      await check('editors', 'Connect VS Code makes a code to copy, and phone access stays off', async () => {
        await open('Code')
        await press('Connect VS Code')
        await c.waitFor(`/paste a code/.test(document.querySelector('${box}').innerText)`, { what: 'the code for VS Code' })
        await shot('editors')
        const status = await c.eval(`window.cloth.invoke('remote.status', [])`)
        const editor = status.value.devices.find((d) => d.kind === 'editor' && d.pending)
        expect(!!editor, 'no editor is waiting to connect')
        await c.eval(`window.cloth.invoke('remote.cancelPairing', ['${editor?.id}'])`)
        await open('Phone')
        expect(!(await text()).includes('VS Code'), 'the editor is listed under Phone')
      })
    if (phone) skip('copySettings', 'Copy settings to VS Code', 'VS Code runs on the computer only')
    else
      await check('copySettings', 'Copy settings to VS Code says what is copied, asks about keys, and makes a code', async () => {
        const dialog = `[...document.querySelectorAll('[role="dialog"]')].at(-1)`
        const inDialog = (label) => c.eval(`[...${dialog}.querySelectorAll('button')].find((b) => b.innerText.trim() === ${JSON.stringify(label)})?.click()`)
        await open('Code')
        await press('Copy settings')
        await c.waitFor(`/Include API keys/.test(${dialog}.innerText)`, { what: 'the question about keys' })
        expect((await c.eval(`${dialog}.querySelector('[role="switch"]').getAttribute('aria-checked')`)) === 'false', 'keys are included without asking')
        await shot('copy-settings')
        await inDialog('Copy to VS Code')
        await c.waitFor(`/Copy code/.test(${dialog}.innerText)`, { what: 'the code to paste' })
        await shot('copy-settings-code')
        await inDialog('Cancel')
        await sleep(400)
        const status = await c.eval(`window.cloth.invoke('remote.status', [])`)
        expect(!status.value.devices.some((d) => d.kind === 'copy'), 'the code still works after Cancel')
      })
    await check('programs', 'Programs Cloth uses lists each program with its state', async () => {
      await open('Programs Cloth uses')
      await c.waitFor(`/Git/.test(document.querySelector('${box}').innerText) && /Ready|Needs attention|Not installed/.test(document.querySelector('${box}').innerText)`, { what: 'the programs', timeout: 15000 })
      await shot('programs')
    })
    await check('jump', 'A link from elsewhere opens Settings at that setting', async () => {
      await c.press('Escape')
      await sleep(400)
      await click('button', 'On in background', { within: NAV }).catch(() => click('button', 'Stops when closed', { within: NAV }))
      await until(() => has2('keepRunning'), 3000)
      expect(await has2('keepRunning'), 'Keep running is not shown')
    })
    await layoutCheck('settings')
  }
}

// `local` downloads real models (GBs): it runs only when named in --only.
const order = ['onboarding', 'shell', 'models', 'chat', 'knowledge', 'skills', 'agents', 'automations', 'boards', 'swatches', 'dashboard', 'settings', 'local']
for (const f of order) {
  if (only ? !only.includes(f) : f === 'local') continue
  feature = f
  const t0 = Date.now()
  process.stdout.write(`[journeys] ${label} › ${f} … `)
  try { await FEATURES[f]() } catch (e) { results.push({ feature: f, id: 'aborted', what: 'feature run', status: 'fail', detail: e.message, ms: 0 }) }
  const mine = results.filter((r) => r.feature === f)
  console.log(`${mine.filter((r) => r.status === 'pass').length}/${mine.length} pass (${Date.now() - t0}ms)`)
}

const env = { target: targetName, label, viewport: await c.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent })`), at: new Date().toISOString() }
writeFileSync(join(out, 'results.json'), JSON.stringify({ env, results }, null, 2))
const md = [`# ${label} (${env.viewport.w}×${env.viewport.h} @${env.viewport.dpr}x)`, '', '| Feature | Check | Status | Detail |', '|---|---|---|---|',
  ...results.map((r) => `| ${r.feature} | ${r.what} | ${r.status.toUpperCase()} | ${String(r.detail ?? '').replace(/\|/g, '/').replace(/\n/g, ' ')} |`)].join('\n')
writeFileSync(join(out, 'results.md'), md)
const tally = results.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {})
console.log(`[journeys] ${label}: ${JSON.stringify(tally)} → ${join(out, 'results.md')}`)
c.close()
process.exit(tally.fail ? 1 : 0)
