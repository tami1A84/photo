// メモリーの曲：@twig のプロモーション動画の音をもとに、このアプリで作った曲（pattern.memory）。外の音源は使わない。
// - 下で、ニ長調の和音が静かに揺れながら続く（32秒の繰り返し）。
// - 写真が替わるたびに、鈴の音を1つだけ鳴らす。順番は、動画で8つのアプリが枝に付くときの8音。
// - 最後の写真で、動画の締めと同じ駆け上がる4音を鳴らす。
// 音を少なく、間をあける。端末の中で波形を計算するので、流すときも動画に入れるときも同じ音になる。

export const SAMPLE_RATE = 44100
/** 写真1枚の時間（src/ui/memory.ts の SLIDE_MS と同じ）。 */
const SLIDE_S = 4

/** 8つのアプリの音（MIDI の番号）：D5 E5 A5 E6 C#5 D5 A5 F#5。 */
export const MELODY = [74, 76, 81, 88, 73, 74, 81, 78]
/** 締めの4音と、鳴らす時刻（秒）。 */
const CLOSING: [number, number][] = [
  [74, 0],
  [76, 0.16],
  [81, 0.34],
  [88, 0.67],
]
/** 下の和音。1つが写真2枚分（8秒）。 */
const CHORDS = [
  [38, 45, 57, 62, 64], // D(add9)
  [43, 50, 59, 62, 69], // G(add9)
  [47, 54, 57, 61, 62], // Bm9
  [45, 52, 57, 62, 64], // Asus4
]
const CHORD_S = SLIDE_S * 2

export interface Stereo {
  left: Float32Array
  right: Float32Array
}
export interface Score {
  sampleRate: number
  /** 下の和音（繰り返す） */
  pad: Stereo
  /** MELODY の順の鈴 */
  bells: Stereo[]
  closing: Stereo
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

function composePad(sampleRate: number): Stereo {
  const length = CHORD_S * CHORDS.length * sampleRate
  const left = new Float32Array(length)
  const right = new Float32Array(length)
  const attack = 2.5
  const release = 2.5
  CHORDS.forEach((tones, c) => {
    const start = c * CHORD_S * sampleRate
    const n = (CHORD_S + release) * sampleRate
    tones.forEach((midi, k) => {
      const gain = k < 2 ? 0.5 : 0.32 // 低い2音を土台に
      const w = (2 * Math.PI * hz(midi)) / sampleRate
      // 左右で少しだけ高さをずらして、広がりを出す
      const wl = w * 0.9985
      const wr = w * 1.0015
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate
        const env = Math.min(1, t / attack) * Math.min(1, (CHORD_S + release - t) / release)
        const j = (start + i) % length // はみ出した余韻は頭へ回して、継ぎ目をなくす
        // ゆっくりした揺れ（繰り返しの境目で途切れないように、全体の時刻で）
        const sway = 1 + 0.18 * Math.sin((2 * Math.PI * 0.375 * j) / sampleRate + k)
        left[j]! += Math.sin(wl * i) * env * gain * sway
        right[j]! += Math.sin(wr * i) * env * gain * sway
      }
    })
  })
  let sum = 0
  for (let i = 0; i < length; i++) sum += left[i]! ** 2 + right[i]! ** 2
  const scale = 0.07 / Math.sqrt(sum / (length * 2))
  for (let i = 0; i < length; i++) {
    left[i]! *= scale
    right[i]! *= scale
  }
  return { left, right }
}

/** 鈴の音。[MIDI, 鳴らす時刻] を並べて、うすい響きを足す。 */
function composeBells(sampleRate: number, notes: [number, number][], gain: number, pan: number): Stereo {
  const ring = 3.2
  const length = Math.round((Math.max(...notes.map((n) => n[1])) + ring) * sampleRate)
  const mono = new Float32Array(length)
  /** 倍音（高さの比、大きさ、弱くなる速さ） */
  const partials: [number, number, number][] = [
    [1, 1, 0.9],
    [2.5, 0.17, 0.35],
    [4.5, 0.1, 0.16],
  ]
  for (const [midi, at] of notes) {
    const start = Math.round(at * sampleRate)
    for (const [ratio, amp, decay] of partials) {
      const w = (2 * Math.PI * hz(midi) * ratio) / sampleRate
      for (let i = 0; start + i < length; i++) {
        const t = i / sampleRate
        mono[start + i]! += Math.sin(w * i) * amp * gain * Math.min(1, t / 0.004) * Math.exp(-t / decay)
      }
    }
  }
  // 少し遅れて返る響き。終わりは 0 にする
  const delay = Math.round(0.33 * sampleRate)
  for (let i = delay; i < length; i++) mono[i]! += mono[i - delay]! * 0.28
  const tail = Math.round(0.4 * sampleRate)
  for (let i = 0; i < tail; i++) mono[length - 1 - i]! *= i / tail
  return { left: mono.map((v) => v * (1 - pan)), right: mono.map((v) => v * (1 + pan)) }
}

export function composeScore(sampleRate = SAMPLE_RATE): Score {
  return {
    sampleRate,
    pad: composePad(sampleRate),
    bells: MELODY.map((m, i) => composeBells(sampleRate, [[m, 0]], 0.2, i % 2 ? 0.18 : -0.18)),
    closing: composeBells(sampleRate, CLOSING, 0.18, 0),
  }
}

/** n 枚目（0 始まり）の写真で鳴らす音。 */
export const soundOf = (score: Score, n: number, last: boolean): Stereo => (last ? score.closing : score.bells[n % score.bells.length]!)

/**
 * 全体が total サンプルの曲の、start から frames サンプル分（左の列、右の列の順）。
 * 和音を繰り返して敷き、4秒ごとに写真の音を重ねる。lastSlide は最後の写真の番号。
 * 頭は1秒で入り、終わりは2秒で消える。
 */
export function musicChunk(score: Score, start: number, frames: number, total: number, lastSlide: number): Float32Array {
  const out = new Float32Array(frames * 2)
  const { pad, sampleRate } = score
  const n = pad.left.length
  for (let i = 0; i < frames; i++) {
    const t = start + i
    out[i] = pad.left[t % n]!
    out[frames + i] = pad.right[t % n]!
  }
  const slide = SLIDE_S * sampleRate
  for (let k = 0; k <= lastSlide && k * slide < start + frames; k++) {
    const sound = soundOf(score, k, k === lastSlide)
    const from = k * slide
    for (let t = Math.max(from, start); t < Math.min(from + sound.left.length, start + frames); t++) {
      out[t - start]! += sound.left[t - from]!
      out[frames + t - start]! += sound.right[t - from]!
    }
  }
  const fadeIn = sampleRate
  const fadeOut = sampleRate * 2
  for (let i = 0; i < frames; i++) {
    const t = start + i
    const g = Math.max(0, Math.min(1, t / fadeIn, (total - t) / fadeOut))
    out[i]! *= g
    out[frames + i]! *= g
  }
  return out
}
