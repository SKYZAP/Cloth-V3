import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildDesign } from '@shared/design'
import { colorToHex, readLook, readLookFromFolder } from '../src/main/design/read-code'

describe('reading a look from code', () => {
  it('understands the ways colours are written', () => {
    expect(colorToHex('#abc')).toBe('#aabbcc')
    expect(colorToHex('rgb(255, 0, 0)')).toBe('#ff0000')
    expect(colorToHex('rgb(0 128 0 / 1)')).toBe('#008000')
    expect(colorToHex('hsl(240, 100%, 50%)')).toBe('#0000ff')
    expect(colorToHex('0 100% 50%')).toBe('#ff0000')
    expect(colorToHex('oklch(1 0 0)')).toBe('#ffffff')
    expect(colorToHex('rgba(0,0,0,0.4)')).toBeNull()
    expect(colorToHex('var(--x)')).toBeNull()
  })

  it('reads named colours, both themes, fonts and corners from CSS variables', () => {
    const look = readLook([
      {
        path: 'src/globals.css',
        text: `:root { --background: #ffffff; --foreground: #101820; --primary: #0f766e; --primary-foreground: #ffffff; --accent: #d97706; --destructive: #dc2626; --radius: 0.75rem; --font-sans: "Manrope", sans-serif; }
.dark { --background: #0b1210; --foreground: #eef5f3; }
body { font-family: var(--font-sans); font-size: 15px; } h1 { font-family: 'Fraunces', serif } code { font-family: "Fira Code", monospace }`
      }
    ])
    expect(look.input).toMatchObject({ brand: '#0f766e', accent: '#d97706', danger: '#dc2626', mode: 'both', fontSans: 'Manrope', fontHeading: 'Fraunces', fontMono: 'Fira Code', baseSize: 15, radius: 12 })
    expect(look.input.overrides.dark).toMatchObject({ background: '#0b1210', text: '#eef5f3' })
    expect(buildDesign(look.input).checks.length).toBeGreaterThan(0)
  })

  it('uses the colour that appears most when none is named, and Tailwind settings when there are some', () => {
    expect(readLook([{ path: 'a.css', text: '.a{color:#7c3aed}.b{background:#7c3aed}.c{color:#16a34a}.d{color:#222}' }]).input.brand).toBe('#7c3aed')
    const tw = readLook([{ path: 'tailwind.config.js', text: "module.exports = { theme: { extend: { colors: { brand: { 500: '#e11d48', 900: '#4c0519' }, ink: '#111827' } } } }" }])
    expect(tw.input.brand).toBe('#e11d48')
  })

  it('scans a folder, skips installed packages, and says so when there is nothing to read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cloth-look-'))
    mkdirSync(join(dir, 'node_modules/x'), { recursive: true })
    writeFileSync(join(dir, 'node_modules/x/a.css'), ':root{--primary:#ff0000}')
    await expect(readLookFromFolder(dir)).rejects.toThrow(/No colours or fonts/)
    writeFileSync(join(dir, 'app.css'), ':root{--primary:#0055ff}')
    expect(await readLookFromFolder(dir)).toMatchObject({ input: { brand: '#0055ff' }, found: { files: ['app.css'], colors: ['#0055ff'] } })
  })
})
