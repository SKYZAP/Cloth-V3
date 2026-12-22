import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { formatBytes, resolveWriteTarget, type ToolkitIoOpts, type ToolkitToolOutput } from './io'
import { mulberry32 } from './noise'

export const AUDIO_PRESETS = [
  'click',
  'impact',
  'footstep',
  'pickup',
  'laser',
  'whoosh',
  'explosion',
  'jump',
  'hit',
  'wind',
  'rain',
  'hum',
  'fluorescent',
  'ocean',
  'fire',
  'cave',
  'pad',
  'bass',
  'arp',
  'chord_loop'
] as const

export type AudioPreset = (typeof AUDIO_PRESETS)[number]
export const AUDIO_SCALES = ['minor', 'major', 'pentatonic', 'dorian'] as const
export type AudioScale = (typeof AUDIO_SCALES)[number]

const SAMPLE_RATE = 44_100
const LOOP_PRESETS = new Set<AudioPreset>(['wind', 'rain', 'hum', 'fluorescent', 'ocean', 'fire', 'cave', 'pad', 'bass', 'arp', 'chord_loop'])

const DEFAULT_DURATION: Record<AudioPreset, number> = {
  click: 0.08,
  impact: 0.55,
  footstep: 0.18,
  pickup: 0.35,
  laser: 0.28,
  whoosh: 0.65,
  explosion: 1.6,
  jump: 0.26,
  hit: 0.22,
  wind: 4.0,
  rain: 4.0,
  hum: 3.0,
  fluorescent: 4.0,
  ocean: 5.0,
  fire: 4.0,
  cave: 5.0,
  pad: 6.0,
  bass: 4.0,
  arp: 4.0,
  chord_loop: 6.0
}

const SCALE_INTERVALS: Record<AudioScale, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  pentatonic: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10]
}

export interface AudioSynthArgs {
  outPath: string
  preset: AudioPreset
  duration?: number
  seed?: number
  pitchHz?: number
  bpm?: number
  scale?: AudioScale
  loop?: boolean
  reverb?: number
  normalizeDb?: number
}

function noteHz(baseHz: number, semitones: number): number {
  return baseHz * Math.pow(2, semitones / 12)
}

function adsr(t: number, dur: number, a: number, d: number, s: number, r: number): number {
  if (t < 0 || t > dur) return 0
  if (t < a) return t / Math.max(1e-4, a)
  if (t < a + d) return 1 - ((t - a) / Math.max(1e-4, d)) * (1 - s)
  const relStart = Math.max(a + d, dur - r)
  if (t < relStart) return s
  return s * (1 - (t - relStart) / Math.max(1e-4, dur - relStart))
}

function lowpass(samples: Float32Array, cutoffHz: number): void {
  const rc = 1 / (2 * Math.PI * Math.max(20, cutoffHz))
  const dt = 1 / SAMPLE_RATE
  const alpha = dt / (rc + dt)
  let prev = 0
  for (let i = 0; i < samples.length; i++) {
    prev += alpha * (samples[i] - prev)
    samples[i] = prev
  }
}

function applyReverb(buf: Float32Array, mix: number): void {
  if (mix <= 0.001) return
  const delays = [1557, 1617, 1491, 1422].map((d) => Math.max(64, Math.round((d * SAMPLE_RATE) / 44_100)))
  const feedback = 0.76
  const wet = new Float32Array(buf.length)
  for (const d of delays) {
    const line = new Float32Array(d)
    let pos = 0
    for (let i = 0; i < buf.length; i++) {
      const delayed = line[pos]
      line[pos] = buf[i] + delayed * feedback
      wet[i] += delayed * 0.25
      pos = (pos + 1) % d
    }
  }
  const m = Math.max(0, Math.min(1, mix))
  for (let i = 0; i < buf.length; i++) buf[i] = buf[i] * (1 - m * 0.45) + wet[i] * m
}

function renderLoopCrossfade(samples: Float32Array, fadeLen: number): Float32Array {
  const f = Math.max(0, Math.min(fadeLen, Math.floor(samples.length / 4)))
  if (f <= 1) return samples
  const outLen = samples.length - f
  const out = new Float32Array(outLen)
  out.set(samples.subarray(0, outLen))
  for (let i = 0; i < f; i++) {
    const t = i / (f - 1)
    const fadeIn = Math.sin(t * Math.PI * 0.5)
    const fadeOut = Math.cos(t * Math.PI * 0.5)
    out[i] = samples[i] * fadeIn + samples[outLen + i] * fadeOut
  }
  return out
}

function synthesizeSamples(
  preset: AudioPreset,
  totalSamples: number,
  seed: number,
  pitchHz: number,
  bpm: number,
  scale: AudioScale
): Float32Array {
  const rand = mulberry32(seed)
  const buf = new Float32Array(totalSamples)
  const dur = totalSamples / SAMPLE_RATE
  const intervals = SCALE_INTERVALS[scale]
  const beatSec = 60 / Math.max(40, Math.min(240, bpm))

  if (preset === 'click') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const env = Math.exp(-t * 95)
      buf[i] = (Math.sin(2 * Math.PI * (pitchHz * 4) * t) * 0.7 + (rand() * 2 - 1) * 0.35) * env
    }
    return buf
  }
  if (preset === 'impact') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const freq = pitchHz * (0.28 + 1.4 * Math.exp(-t * 22))
      const env = Math.exp(-t * 7.5)
      const noise = (rand() * 2 - 1) * Math.exp(-t * 28) * 0.65
      buf[i] = Math.sin(2 * Math.PI * freq * t) * env + noise
    }
    lowpass(buf, 1400)
    return buf
  }
  if (preset === 'footstep') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const env = Math.exp(-t * 28) * Math.min(1, t / 0.004)
      const thud = Math.sin(2 * Math.PI * (78 + 40 * Math.exp(-t * 40)) * t) * Math.exp(-t * 32)
      buf[i] = ((rand() * 2 - 1) * 0.75 + thud * 0.55) * env
    }
    lowpass(buf, 900)
    return buf
  }
  if (preset === 'pickup') {
    let phase = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const f = t < dur * 0.45 ? pitchHz * 2 : noteHz(pitchHz * 2, 7)
      phase += (2 * Math.PI * f) / SAMPLE_RATE
      buf[i] = (Math.sin(phase) + Math.sin(phase * 2) * 0.25) * adsr(t, dur, 0.008, 0.08, 0.65, 0.14)
    }
    return buf
  }
  if (preset === 'laser') {
    let phase = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const f = Math.max(80, pitchHz * 5.5 * Math.exp(-t * 9.5))
      phase += (2 * Math.PI * f) / SAMPLE_RATE
      buf[i] = Math.tanh((Math.sin(phase) + Math.sin(phase * 1.5) * 0.4) * 1.4) * adsr(t, dur, 0.003, 0.08, 0.5, 0.08)
    }
    return buf
  }
  if (preset === 'whoosh') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const arch = Math.sin(Math.PI * (t / dur))
      const cutoff = 180 + arch * arch * 2600
      const alpha = Math.min(0.95, cutoff / SAMPLE_RATE * 6.28)
      lp += alpha * ((rand() * 2 - 1) - lp)
      buf[i] = lp * arch * 1.4
    }
    return buf
  }
  if (preset === 'explosion') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const env = Math.pow(Math.max(0, 1 - t / dur), 1.9) * Math.min(1, t / 0.008)
      const rumble = Math.sin(2 * Math.PI * (42 + 70 * Math.exp(-t * 6)) * t) * 0.7
      buf[i] = ((rand() * 2 - 1) * 0.9 + rumble) * env
    }
    lowpass(buf, 680)
    return buf
  }
  if (preset === 'jump') {
    let phase = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const f = pitchHz * (0.9 + (t / dur) * 1.65)
      phase += (2 * Math.PI * f) / SAMPLE_RATE
      buf[i] = Math.sin(phase) * adsr(t, dur, 0.01, 0.06, 0.7, 0.1)
    }
    return buf
  }
  if (preset === 'hit') {
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const f = pitchHz * (0.6 + 1.1 * Math.exp(-t * 36))
      const env = Math.exp(-t * 18)
      buf[i] = (Math.sin(2 * Math.PI * f * t) * 0.6 + (rand() * 2 - 1) * 0.6) * env
    }
    lowpass(buf, 2200)
    return buf
  }
  if (preset === 'wind') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const gust = 0.55 + 0.45 * Math.sin(2 * Math.PI * (0.28 * t) + Math.sin(0.11 * t) * 2)
      const alpha = (180 + gust * 540) / SAMPLE_RATE * 6.28
      lp += Math.min(0.9, alpha) * ((rand() * 2 - 1) - lp)
      buf[i] = lp * (0.55 + 0.45 * gust)
    }
    return buf
  }
  if (preset === 'rain') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const drop = rand() > 0.997 ? (rand() * 2 - 1) * 0.9 : 0
      lp += 0.18 * ((rand() * 2 - 1) - lp)
      buf[i] = lp * 0.65 + drop * 0.35
    }
    lowpass(buf, 3400)
    return buf
  }
  if (preset === 'hum') {
    const f0 = pitchHz > 160 ? 60 : pitchHz
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const wob = 1 + 0.06 * Math.sin(2 * Math.PI * 0.6 * t)
      buf[i] = (Math.sin(2 * Math.PI * f0 * t) * 0.55 + Math.sin(2 * Math.PI * f0 * 2 * t) * 0.28 + Math.sin(2 * Math.PI * f0 * 3 * t) * 0.14) * wob
    }
    return buf
  }
  if (preset === 'fluorescent') {
    const mains = pitchHz > 160 ? 120 : pitchHz
    let hiss = 0
    let crackle = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      let buzz = 0
      for (let h = 1; h <= 24; h++) buzz += Math.sin(2 * Math.PI * mains * h * t + h * 1.7) * (h % 2 ? 1 : 0.55) * Math.pow(h, -0.85)
      const noise = rand() * 2 - 1
      hiss += 0.35 * (noise - hiss)
      if (rand() > 0.99993) crackle = 0.5
      crackle *= 0.985
      const pulse = 0.5 + 0.5 * Math.abs(Math.sin(Math.PI * mains * t))
      buf[i] = buzz * 0.3 + (noise - hiss) * 0.05 * pulse + noise * crackle * 0.35
    }
    lowpass(buf, 5200)
    return buf
  }
  if (preset === 'ocean') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const wave = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 0.2 * t), 1.6)
      lp += 0.07 * ((rand() * 2 - 1) - lp)
      buf[i] = lp * wave * 1.8
    }
    return buf
  }
  if (preset === 'fire') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const crackle = rand() > 0.9985 ? (rand() * 2 - 1) * 1.2 : 0
      lp += 0.06 * ((rand() * 2 - 1) - lp)
      buf[i] = lp * 1.3 + crackle * 0.45
    }
    lowpass(buf, 1600)
    return buf
  }
  if (preset === 'cave') {
    let lp = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      lp += 0.025 * ((rand() * 2 - 1) - lp)
      const drone = Math.sin(2 * Math.PI * 55 * t) * 0.25 + Math.sin(2 * Math.PI * 82.4 * t) * 0.15
      const drip = Math.sin(2 * Math.PI * 1100 * (t % 2.1)) * Math.exp(-((t % 2.1) * 26)) * 0.18
      buf[i] = lp * 1.5 + drone + drip
    }
    return buf
  }
  if (preset === 'pad') {
    const chord = [intervals[0], intervals[2 % intervals.length], intervals[4 % intervals.length]]
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const breath = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.25 * t)
      let v = 0
      for (let c = 0; c < chord.length; c++) {
        const f = noteHz(pitchHz * 0.5, chord[c])
        v += Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(2 * Math.PI * (f * 1.004) * t)
      }
      buf[i] = (v / (chord.length * 1.4)) * breath
    }
    lowpass(buf, 1200)
    return buf
  }
  if (preset === 'bass') {
    const stepSec = beatSec * 0.5
    const pattern = [0, 0, 3, 5, 0, 0, 7, 5]
    let phase = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const step = Math.floor(t / stepSec)
      const localT = t - step * stepSec
      const semi = intervals[pattern[step % pattern.length] % intervals.length]
      const f = noteHz(pitchHz * 0.25, semi)
      phase += (2 * Math.PI * f) / SAMPLE_RATE
      const env = adsr(localT, stepSec, 0.006, 0.08, 0.45, 0.06)
      buf[i] = Math.tanh((Math.sin(phase) + Math.sin(phase * 2) * 0.45) * 1.5) * env
    }
    lowpass(buf, 750)
    return buf
  }
  if (preset === 'arp') {
    const stepSec = beatSec * 0.25
    let phase = 0
    for (let i = 0; i < totalSamples; i++) {
      const t = i / SAMPLE_RATE
      const step = Math.floor(t / stepSec)
      const localT = t - step * stepSec
      const deg = step % intervals.length
      const oct = Math.floor(step / intervals.length) % 2
      const f = noteHz(pitchHz, intervals[deg] + oct * 12)
      phase += (2 * Math.PI * f) / SAMPLE_RATE
      const env = adsr(localT, stepSec, 0.005, 0.06, 0.25, 0.05)
      buf[i] = (Math.sin(phase) * 0.75 + Math.sin(phase * 2) * 0.25) * env
    }
    return buf
  }
  const prog = [0, 5, 3, 4]
  const barSec = Math.max(0.5, dur / prog.length)
  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE
    const idx = Math.min(prog.length - 1, Math.floor(t / barSec))
    const localT = t - idx * barSec
    const rootDeg = prog[idx]
    let v = 0
    for (const offset of [0, 2, 4]) {
      const deg = rootDeg + offset
      const oct = Math.floor(deg / intervals.length)
      const semi = intervals[deg % intervals.length] + oct * 12
      const f = noteHz(pitchHz * 0.5, semi)
      v += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t)
    }
    buf[i] = (v / 3.9) * adsr(localT, barSec, 0.06, 0.15, 0.7, 0.12)
  }
  lowpass(buf, 1800)
  return buf
}

export function writeWavPcm16(samples: Float32Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataSize = samples.length * 2
  const out = Buffer.allocUnsafe(44 + dataSize)
  out.write('RIFF', 0, 'ascii')
  out.writeUInt32LE(36 + dataSize, 4)
  out.write('WAVE', 8, 'ascii')
  out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(sampleRate, 24)
  out.writeUInt32LE(sampleRate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36, 'ascii')
  out.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    out.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2)
  }
  return out
}

export async function audioSynth(args: AudioSynthArgs, io: ToolkitIoOpts): Promise<ToolkitToolOutput> {
  const outPath = args.outPath.trim().endsWith('.wav') ? args.outPath.trim() : `${args.outPath.trim()}.wav`
  const target = await resolveWriteTarget(outPath, io)
  await mkdir(dirname(target.absPath), { recursive: true })

  const preset = args.preset
  const duration = Math.max(0.05, Math.min(30, Number(args.duration ?? DEFAULT_DURATION[preset])))
  const seed = Math.round(args.seed ?? 1)
  const pitchHz = Math.max(30, Math.min(4000, Number(args.pitchHz ?? 220)))
  const bpm = Math.max(40, Math.min(240, Number(args.bpm ?? 110)))
  const scale: AudioScale = args.scale ?? 'minor'
  const loop = args.loop ?? LOOP_PRESETS.has(preset)
  const reverb = Math.max(0, Math.min(1, Number(args.reverb ?? (LOOP_PRESETS.has(preset) ? 0.25 : 0.08))))
  const normalizeDb = Math.max(-24, Math.min(0, Number(args.normalizeDb ?? -1.0)))

  const fadeSamples = loop ? Math.min(Math.round(SAMPLE_RATE * 0.25), Math.round(SAMPLE_RATE * duration * 0.2)) : 0
  const baseSamples = Math.max(64, Math.round(SAMPLE_RATE * duration))
  const raw = synthesizeSamples(preset, baseSamples + fadeSamples, seed, pitchHz, bpm, scale)
  applyReverb(raw, reverb)
  const samples = loop ? renderLoopCrossfade(raw, fadeSamples) : raw

  let mean = 0
  for (let i = 0; i < samples.length; i++) mean += samples[i]
  mean /= samples.length
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    samples[i] -= mean
    const a = Math.abs(samples[i])
    if (a > peak) peak = a
  }

  const targetGain = Math.pow(10, normalizeDb / 20)
  const scaleGain = peak > 1e-6 ? targetGain / peak : 0
  let sumSq = 0
  let outPeak = 0
  for (let i = 0; i < samples.length; i++) {
    samples[i] *= scaleGain
    const a = Math.abs(samples[i])
    if (a > outPeak) outPeak = a
    sumSq += samples[i] * samples[i]
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length))
  const peakDb = outPeak > 1e-6 ? 20 * Math.log10(outPeak) : -96
  const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : -96

  const wav = writeWavPcm16(samples, SAMPLE_RATE)
  await writeFile(target.absPath, wav)
  if (target.inWorkspace) io.onFile?.(target.absPath)

  const actualSec = samples.length / SAMPLE_RATE
  return {
    text: `OK synthesized '${preset}' audio '${target.displayPath}' (${actualSec.toFixed(2)}s, ${SAMPLE_RATE}Hz mono 16-bit PCM, loop=${loop}, peak=${peakDb.toFixed(1)}dB, rms=${rmsDb.toFixed(1)}dB, ${formatBytes(wav.length)})`,
    images: [],
    files: [target.absPath]
  }
}
