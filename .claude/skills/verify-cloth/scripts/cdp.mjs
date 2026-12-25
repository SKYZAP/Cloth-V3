// Minimal Chrome DevTools Protocol driver shared by control-cloth.mjs and journeys.mjs.
// Works against any CDP endpoint: the Electron desktop window, headless Chrome (phone web UI)
// and an Android WebView forwarded with adb. No dependencies: Node 22's global WebSocket + fetch.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export { sleep }

/** Finds the app's page target on a CDP port. match: substring of the page URL. */
export async function findTarget(port, match = '') {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`)
  const list = await res.json()
  const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl && !t.url.startsWith('devtools://'))
  return pages.find((t) => t.url.includes(match)) ?? null
}

export class Cdp {
  static async connect(port, match = '') {
    const t = await findTarget(port, match)
    if (!t) throw new Error(`no page target matching "${match}" on CDP port ${port}`)
    const c = new Cdp(t)
    await c.open()
    return c
  }

  constructor(target) {
    this.target = target
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
    this.console = []
  }

  open() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.target.webSocketDebuggerUrl)
      this.ws.onopen = async () => {
        await this.send('Runtime.enable')
        await this.send('Page.enable').catch(() => {})
        this.on('Runtime.exceptionThrown', (p) => this.console.push({ level: 'exception', text: p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text }))
        this.on('Runtime.consoleAPICalled', (p) => {
          if (p.type === 'error') this.console.push({ level: 'error', text: p.args.map((a) => a.value ?? a.description ?? '').join(' ') })
        })
        resolve()
      }
      this.ws.onerror = (e) => reject(new Error(`CDP socket error: ${e.message ?? e}`))
      this.ws.onmessage = (m) => {
        const msg = JSON.parse(m.data)
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id)
          this.pending.delete(msg.id)
          msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
        } else if (msg.method) for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params)
      }
    })
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, [])
    this.listeners.get(method).push(fn)
  }

  send(method, params = {}) {
    const id = ++this.id
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.pending.has(id) && (this.pending.delete(id), reject(new Error(`CDP timeout: ${method}`))), 30000)
      timer.unref()
      this.pending.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) })
    })
  }

  close() {
    try { this.ws.close() } catch {}
  }

  /** Evaluates an expression in the page; awaits promises; returns the JSON value. */
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true })
    if (r.exceptionDetails) throw new Error(`page eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
    return r.result.value
  }

  async screenshot() {
    const r = await this.send('Page.captureScreenshot', { format: 'png' })
    return Buffer.from(r.data, 'base64')
  }

  /** Emulates a viewport (phone web / desktop window size). mobile=true also turns on touch. */
  async viewport(width, height, { mobile = false, scale = 1 } = {}) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 0 }).catch(() => {})
  }

  /** Waits until a page predicate (JS expression) is truthy. */
  async waitFor(expr, { timeout = 10000, interval = 150, what = expr } = {}) {
    const end = Date.now() + timeout
    let last
    while (Date.now() < end) {
      try {
        last = await this.eval(expr)
        if (last) return last
      } catch (e) { last = e.message }
      await sleep(interval)
    }
    throw new Error(`timed out after ${timeout}ms waiting for: ${what}`)
  }

  /** Locates a visible element by ARIA-ish role and accessible name; returns its center or null. */
  async locate(role, name, { exact = false, within = null, nth = 0 } = {}) {
    return this.eval(`(${LOCATE})(${JSON.stringify(role)}, ${JSON.stringify(name)}, ${exact}, ${JSON.stringify(within)}, ${nth})`)
  }

  async waitLocate(role, name, opts = {}) {
    const end = Date.now() + (opts.timeout ?? 8000)
    let last = null
    while (Date.now() < end) {
      const at = await this.locate(role, name, opts)
      if (at && !at.covered) return at
      last = at ?? last
      await sleep(150)
    }
    if (last?.covered) throw new Error(`${role} "${name}" is covered by ${last.covered}`)
    throw new Error(`no visible ${role} named "${name}"`)
  }

  /** Real pointer click (mouse or touch) at the element's center, as a user would. */
  async click(role, name, opts = {}) {
    // Wait for the target to stop moving (smooth scrolls, sheet and dialog animations) before pressing it.
    let at = await this.waitLocate(role, name, opts)
    for (let i = 0; i < 15; i++) {
      await sleep(80)
      const again = await this.locate(role, name, opts)
      if (again && !again.covered && again.x === at.x && again.y === at.y) break
      if (again && !again.covered) at = again
    }
    await this.tapAt(at.x, at.y, opts.touch)
    return at
  }

  async tapAt(x, y, touch = false) {
    if (process.env.VERIFY_DEBUG) {
      const under = await this.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); const b = e?.closest('button, a, [role=button]'); return (b?.getAttribute('aria-label') || b?.innerText || e?.tagName || '').trim().replace(/\\s+/g, ' ').slice(0, 50) })()`).catch(() => '?')
      console.error(`[tap] ${touch ? 'touch' : 'mouse'} ${x},${y} on "${under}"`)
    }
    if (touch) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await sleep(40)
      await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      return
    }
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }

  /** Focuses a field by role/name, clears it and types text through the input pipeline. */
  async fill(role, name, text, opts = {}) {
    const at = await this.click(role, name, opts)
    const had = await this.eval(`(() => { const e = document.activeElement; const v = e?.value ?? e?.innerText ?? ''; if (e && 'select' in e) e.select(); else document.execCommand('selectAll'); return v.length })()`)
    // Typed text replaces the selection. A Backspace is sent only to clear: on Android WebView a Backspace
    // followed by insertText drops the inserted text.
    if (text) {
      // On a phone the soft keyboard opens on focus and resizes the page; text typed before it settles can be
      // dropped. Type, check the field, and retry after a longer pause — as a person waits for the keyboard.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (opts.touch) await sleep(300 + attempt * 600)
        await this.eval(`(() => { const e = document.activeElement; if (e && 'select' in e) e.select() })()`)
        await this.send('Input.insertText', { text })
        await sleep(150)
        const v = await this.eval(`(() => { const e = document.activeElement; return e?.value ?? e?.innerText ?? '' })()`)
        if (v.includes(text)) break
        if (attempt < 2) await this.click(role, name, opts)
      }
    } else if (had) {
      await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    }
    return at
  }

  async press(key, { meta = false, ctrl = false, shift = false } = {}) {
    const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowDown: 40, ArrowUp: 38, '/': 191, k: 75 }
    const modifiers = (meta ? 4 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0)
    const base = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: codes[key] ?? 0, modifiers }
    // keyDown with text = a full keydown/keypress/input sequence (works in desktop Chromium and Android WebView).
    if (key === 'Enter') await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r', unmodifiedText: '\r' })
    else await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  /** Visible text of the main region (or body). */
  text(selector = 'main') {
    return this.eval(`(document.querySelector(${JSON.stringify(selector)}) ?? document.body).innerText`)
  }

  /** Compact accessibility outline of interactive and heading elements (the "ARIA snapshot"). */
  aria() {
    return this.eval(`(${ARIA})()`)
  }

  /** Elements wider than the viewport (horizontal overflow) — layout breakage on narrow screens. */
  overflow() {
    return this.eval(`(() => {
      const w = document.documentElement.clientWidth
      const doc = document.scrollingElement.scrollWidth > w + 1
      const bad = [...document.querySelectorAll('body *')].filter((e) => {
        const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false
        const cs = getComputedStyle(e); if (cs.position === 'fixed' && r.right > w + 1) return true
        let p = e.parentElement; while (p) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; p = p.parentElement }
        return r.right > w + 2
      }).slice(0, 5).map((e) => (e.getAttribute('aria-label') || e.tagName.toLowerCase() + '.' + String(e.className).split(' ')[0]).slice(0, 60))
      return { docOverflow: doc, scrollWidth: document.scrollingElement.scrollWidth, width: w, offenders: bad }
    })()`)
  }

  /** Interactive elements smaller than min px on either side (touch-target check). */
  smallTargets(min = 32) {
    return this.eval(`(() => [...document.querySelectorAll('button, a[href], [role=button], input, select, [role=tab]')].filter((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false
      if (r.bottom < 0 || r.top > innerHeight) return false
      return r.width < ${min} && r.height < ${min}
    }).map((e) => (e.getAttribute('aria-label') || e.textContent.trim() || e.tagName).slice(0, 40)))()`)
  }
}

// Shared in-page locator. Roles: button, link, tab, textbox, heading, checkbox, switch, menuitem, option, text, any.
const LOCATE = `function (role, name, exact, within, nth) {
  const norm = (s) => (s ?? '').replace(/\\s+/g, ' ').trim()
  const lc = (s) => norm(s).toLowerCase()
  const accName = (e) => {
    const lb = e.getAttribute('aria-labelledby')
    if (lb) return norm(lb.split(' ').map((id) => document.getElementById(id)?.textContent).join(' '))
    if (e.getAttribute('aria-label')) return norm(e.getAttribute('aria-label'))
    if (e.labels && e.labels[0]) return norm(e.labels[0].textContent)
    const t = norm(e.innerText ?? e.textContent)
    return t || norm(e.getAttribute('title')) || norm(e.getAttribute('placeholder'))
  }
  const sel = {
    button: 'button, [role=button], summary',
    link: 'a, [role=link]',
    tab: '[role=tab], button',
    textbox: 'input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable=true], [role=textbox]',
    heading: 'h1, h2, h3, h4, h5, h6, [role=heading]',
    checkbox: 'input[type=checkbox], [role=checkbox]',
    switch: '[role=switch], input[type=checkbox]',
    menuitem: '[role=menuitem], [role=option], button',
    menuitemradio: '[role=menuitemradio]',
    radio: '[role=radio], input[type=radio]',
    option: '[role=option], option',
    dialog: '[role=dialog], [role=alertdialog]',
    text: '*',
    any: '*'
  }[role] ?? role
  // A scope may match several elements (stacked sheets): search them all, topmost (last) first.
  const roots = within ? [...document.querySelectorAll(within)].reverse() : [document]
  if (!roots.length) return null
  const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 }
  let els = roots.flatMap((root) => [...root.querySelectorAll(sel)]).filter(visible)
  const want = lc(name)
  const match = (e) => {
    const n = role === 'text' ? lc(e.childElementCount ? '' : e.textContent) : lc(accName(e))
    return exact ? n === want : n.includes(want)
  }
  if (role === 'text') els = els.filter((e) => e.childElementCount === 0 || [...e.childNodes].some((c) => c.nodeType === 3 && lc(c.textContent).includes(want)))
  let hits = els.filter((e) => role === 'text' ? lc(e.textContent).includes(want) : match(e))
  // Prefer the innermost / exact matches.
  hits.sort((a, b) => (lc(accName(a)) === want ? 0 : 1) - (lc(accName(b)) === want ? 0 : 1) || (a.contains(b) ? 1 : b.contains(a) ? -1 : 0))
  const e = hits[nth]
  if (!e) return null
  e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
  // scrollIntoView also scrolls a page whose body is overflow:hidden, which no finger or wheel can: undo that, so an
  // element only reachable that way reads as off-screen and later taps aren't shifted.
  const se = document.scrollingElement
  if (se && /hidden|clip/.test(getComputedStyle(document.body).overflowY) && (se.scrollTop || se.scrollLeft)) se.scrollTo(0, 0)
  const r = e.getBoundingClientRect()
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2
  // Off-screen (e.g. a tab bar slid away, a fixed element that cannot scroll into view): not usable.
  if (cx < 1 || cy < 1 || cx > innerWidth - 1 || cy > innerHeight - 1) return null
  const top = document.elementFromPoint(cx, cy)
  const covered = top && top !== e && !e.contains(top) && !top.contains(e) && !(e.labels && [...e.labels].some((l) => l.contains(top)))
  return { x: Math.round(cx), y: Math.round(cy), w: Math.round(r.width), h: Math.round(r.height), name: accName(e).slice(0, 80), tag: e.tagName.toLowerCase(), covered: covered ? (top.getAttribute('aria-label') || top.tagName.toLowerCase() + '.' + String(top.className).split(' ')[0]).slice(0, 60) : null }
}`

const ARIA = `function () {
  const norm = (s) => (s ?? '').replace(/\\s+/g, ' ').trim()
  const out = []
  const walk = (e, depth) => {
    for (const c of e.children) {
      const r = c.getBoundingClientRect()
      if (!r.width || !r.height) { walk(c, depth); continue }
      const tag = c.tagName.toLowerCase()
      const role = c.getAttribute('role') || ({ button: 'button', a: 'link', input: 'textbox', textarea: 'textbox', select: 'combobox', h1: 'heading', h2: 'heading', h3: 'heading', nav: 'navigation', main: 'main', aside: 'complementary', dialog: 'dialog' })[tag]
      if (role) {
        const name = norm(c.getAttribute('aria-label') || (['input', 'textarea'].includes(tag) ? c.getAttribute('placeholder') || c.value : c.innerText)).slice(0, 70)
        const state = [c.getAttribute('aria-selected') === 'true' && 'selected', c.getAttribute('aria-pressed') === 'true' && 'pressed', c.disabled && 'disabled', c.getAttribute('aria-current') && 'current'].filter(Boolean).join(',')
        out.push('  '.repeat(depth) + '- ' + role + (name ? ' "' + name + '"' : '') + (state ? ' [' + state + ']' : ''))
        if (['button', 'link', 'textbox', 'heading', 'combobox'].includes(role)) continue
        walk(c, depth + 1)
      } else walk(c, depth)
    }
  }
  walk(document.body, 0)
  return out.join('\\n')
}`
