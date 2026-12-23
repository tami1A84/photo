// メモリーの音楽を流す（Web Audio）。Safari は、人が押した処理の中でしか音を出せないので、押したら unlockAudio()。
// 流しているあいだは audioSession を playback にする（消音モードでも鳴る。Safari 16.4 から）。

import { composeScore, soundOf, type Score, type Stereo } from './music'

let ctx: AudioContext | null = null
let gain: GainNode | null = null
let source: AudioBufferSourceNode | null = null
let score: Score | null = null
let fadeTimer = 0

export const musicScore = () => (score ??= composeScore())

function bufferOf(context: AudioContext, { left, right }: Stereo): AudioBuffer {
  const buffer = context.createBuffer(2, left.length, musicScore().sampleRate)
  buffer.getChannelData(0).set(left)
  buffer.getChannelData(1).set(right)
  return buffer
}

function session(type: 'auto' | 'playback') {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  if (!s) return
  try {
    s.type = type
  } catch {
    /* 変えられなくても、音の出方が端末の設定のままになるだけ */
  }
}

/** 押した処理の中で呼ぶ。 */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext()
    void ctx.resume().catch(() => {})
  } catch {
    ctx = null
  }
}

export function playMusic() {
  if (!ctx) return
  clearTimeout(fadeTimer)
  session('playback')
  if (!source) {
    gain = ctx.createGain()
    gain.connect(ctx.destination)
    // 下の和音は繰り返し。写真の音は ringPhoto で重ねる
    source = ctx.createBufferSource()
    source.buffer = bufferOf(ctx, musicScore().pad)
    source.loop = true
    source.connect(gain)
    source.start()
  }
  gain!.gain.cancelScheduledValues(ctx.currentTime)
  gain!.gain.value = 1
  void ctx.resume().catch(() => {})
}

/** 写真が替わったときの音（流しているあいだだけ）。 */
export function ringPhoto(n: number, last: boolean) {
  if (!ctx || !gain) return
  const bell = ctx.createBufferSource()
  bell.buffer = bufferOf(ctx, soundOf(musicScore(), n, last))
  bell.connect(gain)
  bell.start()
}

export function pauseMusic() {
  if (!ctx) return
  void ctx.suspend().catch(() => {})
  session('auto')
}

/** 次は曲の頭から。 */
export function stopMusic() {
  clearTimeout(fadeTimer)
  source?.stop()
  source?.disconnect()
  gain?.disconnect()
  source = null
  gain = null
  pauseMusic()
}

export function fadeOutMusic(seconds = 2) {
  if (!ctx || !gain) return
  clearTimeout(fadeTimer)
  gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime)
  gain.gain.linearRampToValueAtTime(0, ctx.currentTime + seconds)
  fadeTimer = window.setTimeout(stopMusic, seconds * 1000)
}
