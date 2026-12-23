// メモリーを動画（MP4：H.264 と AAC）にする。端末の中で1コマずつ描いて WebCodecs で圧縮する（pattern.memory）。
// どこにも送らない。できたファイルは、人が共有シートから保存する。
// 映像の圧縮は Safari 16.4 から、音の圧縮（AudioEncoder）は Safari 26 から。音が作れない端末では音楽なし。

import { AudioSample, AudioSampleSource, BufferTarget, canEncodeAudio, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } from 'mediabunny'
import { musicChunk } from './music'
import { musicScore } from './soundtrack'
import type { Item } from './store'

export const FPS = 30
export const SLIDE_S = 4
export const FADE_S = 0.8
const ZOOM = 1.08
const VIDEO_BITRATE = 6_000_000
const AUDIO_BITRATE = 128_000

/** 画面の向きに合わせた大きさ。 */
export function videoSize(portrait: boolean): { width: number; height: number } {
  return portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
}

/** 1枚を置く場所。画面と同じ向きの写真は画面いっぱい、違う向きは全体が見えるように。zoom は中心から。 */
export function placeOf(iw: number, ih: number, W: number, H: number, zoom = 1) {
  const fill = ih > iw === H > W
  const s = (fill ? Math.max : Math.min)(W / iw, H / ih) * zoom
  const w = iw * s
  const h = ih * s
  return { x: (W - w) / 2, y: (H - h) / 2, w, h }
}

/** n 枚目（0 始まり）の、出てから t 秒のときの寄り方。流す画面と同じく、1枚ごとに向きを変える。 */
export function zoomAt(n: number, t: number): number {
  const p = Math.min(1, t / (SLIDE_S + FADE_S))
  return 1 + (ZOOM - 1) * (n % 2 ? 1 - p : p)
}

interface Picture {
  canvas: HTMLCanvasElement
  w: number
  h: number
}

/** 写真を一度だけ、動画に要る大きさに縮めておく。 */
async function picture(blob: Blob, W: number, H: number): Promise<Picture> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('image'))
      img.src = url
    })
    const at = placeOf(img.naturalWidth, img.naturalHeight, W, H, ZOOM)
    const k = Math.min(1, at.w / img.naturalWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { canvas, w: img.naturalWidth, h: img.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export interface VideoOptions {
  items: Item[]
  year: number
  portrait: boolean
  music: boolean
  load: (item: Item) => Promise<Blob>
  onProgress: (ratio: number) => void
  signal: AbortSignal
}

export interface VideoResult {
  file: File
  /** 読み込めずに入らなかった枚数 */
  skipped: number
  /** 音楽を入れるはずが、この端末では音を作れなかった */
  silent: boolean
}

export async function makeMemoryVideo(o: VideoOptions): Promise<VideoResult> {
  const { width: W, height: H } = videoSize(o.portrait)
  if (!(await canEncodeVideo('avc', { width: W, height: H, bitrate: VIDEO_BITRATE }))) throw new Error('unsupported')
  const score = o.music ? musicScore() : null
  const sound = !!score && (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: score.sampleRate, bitrate: AUDIO_BITRATE }))

  // 次の写真を1枚だけ先に読む。読めないものは飛ばす
  let cursor = 0
  let skipped = 0
  async function nextPicture(): Promise<Picture | null> {
    while (cursor < o.items.length) {
      o.signal.throwIfAborted()
      const item = o.items[cursor++]!
      try {
        return await picture(await o.load(item), W, H)
      } catch {
        skipped++
      }
    }
    return null
  }

  let current = await nextPicture()
  if (!current) throw new Error('no pictures')

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d', { alpha: false })!
  // 溶けて移るときは、次の1コマを別の面に描いてから重ねる（流す画面の見え方と同じ）
  const layer = document.createElement('canvas')
  layer.width = W
  layer.height = H
  const over = layer.getContext('2d', { alpha: false })!
  const css = getComputedStyle(document.documentElement)
  const ground = css.getPropertyValue('--viewer-bg').trim() || 'black'
  const ink = css.getPropertyValue('--viewer-label').trim() || 'white'
  const font = css.getPropertyValue('--font-ui').trim() || 'system-ui, sans-serif'

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const video = new CanvasSource(canvas, { codec: 'avc', bitrate: VIDEO_BITRATE, keyFrameInterval: 2 })
  output.addVideoTrack(video, { frameRate: FPS })
  const audio = sound ? new AudioSampleSource({ codec: 'aac', bitrate: AUDIO_BITRATE }) : null
  if (audio) output.addAudioTrack(audio)

  /** 1コマ：黒い地（違う向きの写真の余白）に、寄った写真を置く。 */
  function draw(to: CanvasRenderingContext2D, p: Picture, n: number, t: number) {
    const at = placeOf(p.w, p.h, W, H, zoomAt(n, t))
    to.fillStyle = ground
    to.fillRect(0, 0, W, H)
    to.drawImage(p.canvas, at.x, at.y, at.w, at.h)
  }

  function title(alpha: number) {
    if (alpha <= 0) return
    const pad = Math.round(Math.min(W, H) * 0.06)
    const big = Math.round(Math.min(W, H) * 0.11)
    const small = Math.round(Math.min(W, H) * 0.048)
    g.globalAlpha = alpha
    g.fillStyle = ink
    g.shadowColor = ground
    g.shadowBlur = small / 2
    g.font = `700 ${big}px ${font}`
    g.fillText(`${o.year}年`, pad, H - pad - small * 2)
    g.font = `600 ${small}px ${font}`
    g.fillText('一年の振り返り', pad, H - pad)
    g.shadowBlur = 0
    g.globalAlpha = 1
  }

  try {
    await output.start()
    let previous: Picture | null = null
    let samples = 0
    for (let n = 0; current; n++) {
      const following = await nextPicture()
      for (let f = 0; f < SLIDE_S * FPS; f++) {
        o.signal.throwIfAborted()
        const t = f / FPS
        if (previous && t < FADE_S) {
          draw(g, previous, n - 1, SLIDE_S + t)
          draw(over, current, n, t)
          g.globalAlpha = t / FADE_S
          g.drawImage(layer, 0, 0)
          g.globalAlpha = 1
        } else draw(g, current, n, t)
        title(n === 0 ? 1 : n === 1 ? 1 - t / FADE_S : 0)
        await video.add(n * SLIDE_S + t, 1 / FPS)
        if (f % 15 === 14) {
          // 進み具合を画面に出せるように、ときどき手を離す
          o.onProgress(Math.min(0.99, (n + f / (SLIDE_S * FPS)) / Math.max(1, o.items.length - skipped)))
          await new Promise((r) => setTimeout(r))
        }
      }
      if (audio && score) {
        // 映像と同じところまで音を足す。最後の1枚で締めの音を鳴らして、消えていく
        const end = Math.round((n + 1) * SLIDE_S * score.sampleRate)
        const total = following ? Number.MAX_SAFE_INTEGER : end
        const lastSlide = following ? Number.MAX_SAFE_INTEGER : n
        const sample = new AudioSample({
          data: musicChunk(score, samples, end - samples, total, lastSlide) as Float32Array<ArrayBuffer>,
          format: 'f32-planar',
          numberOfChannels: 2,
          sampleRate: score.sampleRate,
          timestamp: samples / score.sampleRate,
        })
        await audio.add(sample)
        sample.close()
        samples = end
      }
      previous = current
      current = following
    }
    await output.finalize()
  } catch (e) {
    await output.cancel().catch(() => {})
    throw e
  }
  o.onProgress(1)
  const file = new File([output.target.buffer!], `memory-${o.year}.mp4`, { type: 'video/mp4' })
  return { file, skipped, silent: o.music && !sound }
}
