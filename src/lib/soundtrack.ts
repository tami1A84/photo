// メモリーの音楽を流す（Web Audio）。Safari は、人が押した処理の中でしか音を出せないので、押したら unlockAudio()。
// 流しているあいだは audioSession を playback にする（消音モードでも鳴る。Safari 16.4 から）。

import { composeLoop, type Loop } from './music'

let ctx: AudioContext | null = null
let gain: GainNode | null = null
let source: AudioBufferSourceNode | null = null
let loop: Loop | null = null
let fadeTimer = 0

export const musicLoop = () => (loop ??= composeLoop())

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
    const { left, right, sampleRate } = musicLoop()
    const buffer = ctx.createBuffer(2, left.length, sampleRate)
    buffer.getChannelData(0).set(left)
    buffer.getChannelData(1).set(right)
    gain = ctx.createGain()
    gain.connect(ctx.destination)
    source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(gain)
    source.start()
  }
  gain!.gain.cancelScheduledValues(ctx.currentTime)
  gain!.gain.value = 1
  void ctx.resume().catch(() => {})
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
