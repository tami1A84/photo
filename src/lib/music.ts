// メモリーの音楽：このアプリで作った短い繰り返しの曲（pattern.memory）。外の音源は使わない。
// 端末の中で波形を計算するので、流すときも動画に入れるときも同じ音になる。通信はしない。

export const SAMPLE_RATE = 44100
const BPM = 72
const BEAT = 60 / BPM
const BAR = BEAT * 4

export interface Loop {
  left: Float32Array
  right: Float32Array
  sampleRate: number
}

/** 8小節の和音（低い音、重ねる音）。MIDI の番号。 */
const CHORDS: [number, number[]][] = [
  [48, [60, 64, 67, 74]], // Cadd9
  [47, [59, 62, 67, 74]], // G/B
  [45, [60, 64, 67, 69]], // Am7
  [41, [57, 60, 64, 69]], // Fmaj7
  [40, [60, 64, 67, 72]], // C/E
  [41, [57, 60, 64, 72]], // Fmaj7
  [38, [57, 60, 62, 65]], // Dm7
  [43, [55, 60, 62, 67]], // Gsus4
]
/** 分散和音の順番（8分音符）。和音の中の何番目か。 */
const PATTERN = [0, 1, 2, 3, 2, 1, 3, 2]

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

export function composeLoop(sampleRate = SAMPLE_RATE): Loop {
  const length = Math.round(BAR * CHORDS.length * sampleRate)
  const left = new Float32Array(length)
  const right = new Float32Array(length)

  /** 1音を足す。はみ出した余韻は頭へ回して、継ぎ目をなくす。 */
  function note(midi: number, at: number, seconds: number, gain: number, pan: number, shape: (t: number) => number, harmonics: number[]) {
    const start = Math.round(at * sampleRate)
    const n = Math.round(seconds * sampleRate)
    const w = (2 * Math.PI * hz(midi)) / sampleRate
    const gl = gain * (1 - pan) * 0.5
    const gr = gain * (1 + pan) * 0.5
    for (let i = 0; i < n; i++) {
      let v = 0
      for (let k = 0; k < harmonics.length; k++) v += harmonics[k]! * Math.sin(w * (k + 1) * i)
      v *= shape(i / sampleRate)
      const j = (start + i) % length
      left[j]! += v * gl
      right[j]! += v * gr
    }
  }

  /** ゆっくり立ち上がって、ゆっくり消える（下で鳴る和音）。 */
  const pad = (hold: number) => (t: number) => Math.min(1, t / 0.9) * (t < hold ? 1 : Math.max(0, 1 - (t - hold) / 1.2))
  /** はじいてすぐ弱くなる（分散和音）。 */
  const pluck = (t: number) => Math.min(1, t / 0.006) * Math.exp(-t / 0.55) * Math.min(1, (2.2 - t) / 0.2)

  CHORDS.forEach(([bass, tones], bar) => {
    const at = bar * BAR
    note(bass, at, BAR + 1.2, 0.22, 0, pad(BAR), [1, 0.15])
    tones.forEach((m, i) => note(m, at, BAR + 1.2, 0.055, i % 2 ? 0.4 : -0.4, pad(BAR), [1, 0.2, 0.05]))
    PATTERN.forEach((p, step) => note(tones[p]! + 12, at + (step * BEAT) / 2, 2.2, step % 4 ? 0.09 : 0.13, step % 2 ? 0.25 : -0.25, pluck, [1, 0.28, 0.08]))
  })

  let peak = 0
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!))
  const scale = peak ? 0.6 / peak : 1
  for (let i = 0; i < length; i++) {
    left[i]! *= scale
    right[i]! *= scale
  }
  return { left, right, sampleRate }
}

/**
 * 全体が total サンプルの曲の、start から frames サンプル分（左の列、右の列の順）。
 * 繰り返して敷き、頭は1秒で入り、終わりは2秒で消える。
 */
export function musicChunk(loop: Loop, start: number, frames: number, total: number): Float32Array {
  const out = new Float32Array(frames * 2)
  const fadeIn = loop.sampleRate
  const fadeOut = loop.sampleRate * 2
  const n = loop.left.length
  for (let i = 0; i < frames; i++) {
    const t = start + i
    const g = Math.max(0, Math.min(1, t / fadeIn, (total - t) / fadeOut))
    out[i] = loop.left[t % n]! * g
    out[frames + i] = loop.right[t % n]! * g
  }
  return out
}
