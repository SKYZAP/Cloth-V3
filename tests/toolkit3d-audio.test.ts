import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { audioSynth } from '../src/main/toolkit3d/audio'

describe('toolkit3d audio_synth', () => {
  let workspace = ''

  beforeAll(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'cloth-audio-test-'))
  })

  afterAll(async () => {
    if (workspace) await rm(workspace, { recursive: true, force: true })
  })

  it('writes valid 16-bit PCM WAV files for SFX, seamless ambient loops, and music stems', async () => {
    const io = { workspace, writable: true, includeImages: false }
    const click = await audioSynth({ outPath: 'audio/click.wav', preset: 'click', duration: 0.1 }, io)
    const wind = await audioSynth({ outPath: 'audio/wind.wav', preset: 'wind', duration: 1.0, loop: true }, io)
    const arp = await audioSynth({ outPath: 'audio/arp.wav', preset: 'arp', duration: 1.5, bpm: 120, scale: 'pentatonic' }, io)

    expect(click.text).toContain('click')
    expect(wind.text).toContain('loop=true')
    expect(arp.text).toContain('arp')

    for (const rel of ['audio/click.wav', 'audio/wind.wav', 'audio/arp.wav']) {
      const buf = await readFile(join(workspace, rel))
      expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF')
      expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE')
      expect(buf.readUInt16LE(20)).toBe(1)
      expect(buf.readUInt16LE(22)).toBe(1)
      expect(buf.readUInt32LE(24)).toBe(44100)
      expect(buf.readUInt16LE(34)).toBe(16)
      const samples = buf.readUInt32LE(40) / 2
      let peak = 0
      for (let i = 0; i < samples; i++) {
        const v = Math.abs(buf.readInt16LE(44 + i * 2)) / 32767
        if (v > peak) peak = v
      }
      expect(peak).toBeGreaterThan(0.5)
      expect(peak).toBeLessThanOrEqual(1.0)
    }

    const windBuf = await readFile(join(workspace, 'audio/wind.wav'))
    const windCount = windBuf.readUInt32LE(40) / 2
    const first = windBuf.readInt16LE(44)
    const last = windBuf.readInt16LE(44 + (windCount - 1) * 2)
    expect(Math.abs(first - last)).toBeLessThan(8000)
  })
})
