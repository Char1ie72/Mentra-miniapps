/**
 * Handpan Lens — on-device pitch detection from raw mic chunks.
 *
 * Mentra delivers audio as base64 chunks whose format depends on the
 * phone's mic mode: PCM or LC3 (AudioChunkData {data, sampleRate?,
 * format?}). Pitch detection needs PCM samples, so LC3 (or any other
 * compressed format) is reported honestly and the app stays in manual
 * mode — detection is never faked.
 *
 * Pipeline: decode PCM → energy onset detection (a strike is a sharp
 * rise over the noise floor) → autocorrelation pitch on the ring that
 * follows → match against the calibrated fundamentals for notes 1–9,
 * allowing the detected pitch to be a harmonic (×2, ×3) of the true
 * fundamental with a penalty, because handpan tone fields ring with
 * strong overtones. A refractory period after each onset means one
 * ringing strike advances the tablature once; a repeated note needs a
 * fresh strike.
 */

export type AudioFormatKind = "pcm16" | "pcm-float" | "pcm8" | "compressed" | "unknown"

/** Classify the format string Mentra reports (may be missing). */
export function classifyFormat(format: string | undefined): AudioFormatKind {
  if (!format) return "unknown"
  const f = format.toLowerCase()
  if (f.includes("lc3") || f.includes("opus") || f.includes("aac") || f.includes("mp3")) {
    return "compressed"
  }
  if (f.includes("float")) return "pcm-float"
  if (f.includes("8") && (f.includes("pcm") || f.includes("u8") || f.includes("s8"))) {
    return "pcm8"
  }
  if (f.includes("pcm") || f.includes("s16") || f.includes("int16") || f.includes("16")) {
    return "pcm16"
  }
  return "unknown"
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Base64 → bytes, without relying on atob existing in the JSContext. */
export function decodeBase64(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "")
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (const ch of clean) {
    if (ch === "=") break
    const value = B64.indexOf(ch)
    if (value < 0) continue
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return new Uint8Array(out)
}

/** Decode a PCM chunk into mono samples in [-1, 1]. */
export function decodePcm(bytes: Uint8Array, kind: AudioFormatKind): Float32Array {
  if (kind === "pcm-float") {
    const count = Math.floor(bytes.length / 4)
    const samples = new Float32Array(count)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i < count; i++) {
      const v = view.getFloat32(i * 4, true)
      samples[i] = Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0
    }
    return samples
  }
  if (kind === "pcm8") {
    const samples = new Float32Array(bytes.length)
    for (let i = 0; i < bytes.length; i++) samples[i] = (bytes[i] - 128) / 128
    return samples
  }
  // Default: 16-bit little-endian, the usual Mentra PCM shape.
  const count = Math.floor(bytes.length / 2)
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    let v = bytes[i * 2] | (bytes[i * 2 + 1] << 8)
    if (v >= 0x8000) v -= 0x10000
    samples[i] = v / 32768
  }
  return samples
}

export function rms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

export function peak(samples: ArrayLike<number>): number {
  let max = 0
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i])
    if (a > max) max = a
  }
  return max
}

// ---- pitch estimation --------------------------------------------------------

export interface PitchEstimate {
  /** Estimated fundamental in Hz. */
  hz: number
  /** Normalised autocorrelation at the chosen lag, 0–1. */
  confidence: number
}

export const MIN_HZ = 65
export const MAX_HZ = 1400

/**
 * Autocorrelation pitch estimate. Picks the shortest lag whose
 * correlation is close to the best (octave-down guard), then refines
 * with parabolic interpolation. Returns null for silence/noise.
 */
export function estimatePitch(
  samples: ArrayLike<number>,
  sampleRate: number,
): PitchEstimate | null {
  const n = samples.length
  if (n < 512 || sampleRate <= 0) return null
  const level = rms(samples)
  if (level < 0.004) return null

  // Remove DC offset.
  let mean = 0
  for (let i = 0; i < n; i++) mean += samples[i]
  mean /= n
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = samples[i] - mean

  const minLag = Math.max(2, Math.floor(sampleRate / MAX_HZ))
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / MIN_HZ))
  if (maxLag <= minLag) return null

  const corr = new Float32Array(maxLag + 2)
  let bestLag = -1
  let bestCorr = 0
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0
    let denA = 0
    let denB = 0
    const limit = n - lag
    for (let i = 0; i < limit; i++) {
      const a = x[i]
      const b = x[i + lag]
      num += a * b
      denA += a * a
      denB += b * b
    }
    const den = Math.sqrt(denA * denB)
    const c = den > 0 ? num / den : 0
    corr[lag] = c
    if (c > bestCorr) {
      bestCorr = c
      bestLag = lag
    }
  }
  if (bestLag < 0 || bestCorr < 0.55) return null

  // Octave guard: prefer the shortest lag that is nearly as good and is
  // a local peak — handpan overtones make double-period lags tempting.
  let chosen = bestLag
  for (let lag = minLag + 1; lag < bestLag; lag++) {
    if (
      corr[lag] >= bestCorr * 0.92 &&
      corr[lag] >= corr[lag - 1] &&
      corr[lag] >= corr[lag + 1]
    ) {
      chosen = lag
      break
    }
  }

  // Parabolic interpolation around the peak for a finer estimate.
  let shift = 0
  if (chosen > minLag && chosen < maxLag) {
    const a = corr[chosen - 1]
    const b = corr[chosen]
    const c = corr[chosen + 1]
    const den = a - 2 * b + c
    if (den !== 0) shift = (0.5 * (a - c)) / den
    if (!Number.isFinite(shift) || Math.abs(shift) > 1) shift = 0
  }
  const hz = sampleRate / (chosen + shift)
  if (hz < MIN_HZ * 0.9 || hz > MAX_HZ * 1.1) return null
  return {hz, confidence: Math.max(0, Math.min(1, corr[chosen]))}
}

// ---- matching against calibrated notes ---------------------------------------

/** Calibrated fundamental per note number; index 0 unused, 1–9 used. */
export type NoteProfile = (number | null)[]

export function emptyProfile(): NoteProfile {
  return [null, null, null, null, null, null, null, null, null, null]
}

export function calibratedCount(profile: NoteProfile): number {
  let count = 0
  for (let note = 1; note <= 9; note++) if (profile[note]) count++
  return count
}

export function centsBetween(a: number, b: number): number {
  return Math.abs(1200 * Math.log2(a / b))
}

export interface NoteMatch {
  note: number
  /** Distance from the calibrated fundamental, in cents (after harmonic fold). */
  cents: number
  /** Which harmonic of the fundamental was detected (1 = fundamental). */
  harmonic: number
  /** 0–1 combined score. */
  score: number
}

/**
 * Match a detected pitch to the nearest calibrated note. The detected
 * pitch may be the fundamental or its 2nd/3rd harmonic; harmonic
 * matches carry a penalty so a true fundamental match wins ties.
 * Returns null when nothing is within tolerance.
 */
export function matchNote(
  hz: number,
  confidence: number,
  profile: NoteProfile,
  toleranceCents = 75,
): NoteMatch | null {
  let best: NoteMatch | null = null
  for (let note = 1; note <= 9; note++) {
    const fundamental = profile[note]
    if (!fundamental || fundamental <= 0) continue
    for (const harmonic of [1, 2, 3]) {
      const cents = centsBetween(hz / harmonic, fundamental)
      const penalty = harmonic === 1 ? 0 : harmonic === 2 ? 18 : 32
      const effective = cents + penalty
      if (cents > toleranceCents) continue
      const score = confidence * Math.max(0, 1 - effective / 160)
      if (!best || effective < best.cents + (best.harmonic === 1 ? 0 : best.harmonic === 2 ? 18 : 32)) {
        best = {note, cents, harmonic, score}
      }
    }
  }
  return best
}

// ---- onset detection -----------------------------------------------------------

export type Sensitivity = "low" | "medium" | "high"

const SENSITIVITY: Record<Sensitivity, {minLevel: number; riseRatio: number}> = {
  low: {minLevel: 0.055, riseRatio: 3.2},
  medium: {minLevel: 0.032, riseRatio: 2.6},
  high: {minLevel: 0.018, riseRatio: 2.1},
}

export interface OnsetEvent {
  /** Sample index (in the detector's stream) where the strike began. */
  atSample: number
  level: number
}

/**
 * Streaming strike detector. Feed decoded chunks; it reports an onset
 * when the short-term level jumps well above the adaptive noise floor.
 * A refractory window after each onset stops one ringing note from
 * retriggering, while still allowing a fresh strike on the same note.
 */
export class OnsetDetector {
  private noiseFloor = 0.006
  private recentLevel = 0
  private samplesSeen = 0
  private lastOnsetSample = -Infinity
  private armed = true
  sensitivity: Sensitivity = "medium"

  constructor(private sampleRate: number) {}

  setSampleRate(sampleRate: number): void {
    if (sampleRate > 0) this.sampleRate = sampleRate
  }

  get floor(): number {
    return this.noiseFloor
  }

  get level(): number {
    return this.recentLevel
  }

  reset(): void {
    this.noiseFloor = 0.006
    this.recentLevel = 0
    this.armed = true
    this.lastOnsetSample = -Infinity
  }

  /**
   * Feed one chunk. Returns an onset if a strike started in this chunk.
   * `chunkStartSample` is the absolute index of samples[0].
   */
  feed(samples: Float32Array, chunkStartSample: number): OnsetEvent | null {
    const cfg = SENSITIVITY[this.sensitivity]
    // Analyse in ~10 ms frames so a strike mid-chunk is still caught.
    const frameSize = Math.max(64, Math.round(this.sampleRate / 100))
    let onset: OnsetEvent | null = null
    for (let start = 0; start + frameSize <= samples.length; start += frameSize) {
      const frame = samples.subarray(start, start + frameSize)
      const level = rms(frame)
      const atSample = chunkStartSample + start
      const sinceOnset = atSample - this.lastOnsetSample
      const refractory = Math.round(this.sampleRate * 0.32)

      if (!this.armed) {
        // Re-arm once the ring has decayed or enough time has passed,
        // so a repeated strike on the same note registers again.
        if (level < Math.max(cfg.minLevel * 0.8, this.noiseFloor * 2.2) || sinceOnset > this.sampleRate * 0.9) {
          this.armed = true
        }
      }

      const threshold = Math.max(cfg.minLevel, this.noiseFloor * cfg.riseRatio)
      if (
        this.armed &&
        sinceOnset >= refractory &&
        level > threshold &&
        level > this.recentLevel * 1.45
      ) {
        onset = {atSample, level}
        this.lastOnsetSample = atSample
        this.armed = false
      } else if (level < threshold) {
        // Track the quiet background only; strikes must not raise it.
        this.noiseFloor = this.noiseFloor * 0.96 + Math.max(level, 0.0015) * 0.04
      }
      this.recentLevel = level
      this.samplesSeen = atSample + frameSize
    }
    return onset
  }
}
