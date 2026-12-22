// 写真を描き直す（flow.upload）。向きは絵に焼き込み、EXIF や位置情報は残さない。
// 送るのは2つ：見るための写真（長い辺 FULL_SIDE まで）と、並べるための小さな写真（短い辺 THUMB_SIDE）。
// Safari は HEIC も読めるので、iPhone の写真をそのまま選べる。

import { takenAt } from './exif'

export const ACCEPT = 'image/*'
/** 長い辺の上限。iPhone の写真（4032×3024）はそのまま。 */
export const FULL_SIDE = 4096
/** Safari のキャンバスの面積の上限（約1677万画素）より少し小さく。 */
export const MAX_PIXELS = 16_000_000
/** 並べるための写真の短い辺。3列の格子で、画面の解像度に足りる大きさ。 */
export const THUMB_SIDE = 480
const FULL_QUALITY = 0.9
const THUMB_QUALITY = 0.8

export interface Picture {
  bytes: Uint8Array
  type: string
  w: number
  h: number
}

export interface Prepared {
  full: Picture
  thumb: Picture
  /** 撮った日時（EXIF）。なければファイルの日時 */
  taken: number
}

export class ImageError extends Error {
  constructor() {
    super('read')
    this.name = 'ImageError'
  }
}

/** 描き直す大きさ。長い辺と面積の上限に収める（拡大はしない）。 */
export function fitFull(w: number, h: number): { w: number; h: number } {
  const s = Math.min(1, FULL_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)))
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }
}

export function fitThumb(w: number, h: number): { w: number; h: number } {
  const s = Math.min(1, THUMB_SIDE / Math.min(w, h))
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) }
}

async function decode(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    if (!img.naturalWidth || !img.naturalHeight) throw new ImageError()
    return img
  } catch {
    URL.revokeObjectURL(url)
    throw new ImageError()
  }
}

async function draw(img: HTMLImageElement, size: { w: number; h: number }, type: string, quality: number): Promise<Picture> {
  const canvas = document.createElement('canvas')
  canvas.width = size.w
  canvas.height = size.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ImageError()
  if (type === 'image/jpeg') {
    // 透ける部分は白い地に
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, size.w, size.h)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, size.w, size.h)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality))
  // メモリを早く返す（Safari はキャンバスを溜めると描けなくなる）
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new ImageError()
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type || type, w: size.w, h: size.h }
}

export async function prepare(file: File): Promise<Prepared> {
  const head = await file.slice(0, 256 * 1024).arrayBuffer().catch(() => null)
  const exif = head ? takenAt(head) : null
  const img = await decode(file)
  try {
    const w = img.naturalWidth
    const h = img.naturalHeight
    const fullType = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    const full = await draw(img, fitFull(w, h), fullType, FULL_QUALITY)
    const thumb = await draw(img, fitThumb(w, h), 'image/jpeg', THUMB_QUALITY)
    const now = Math.floor(Date.now() / 1000)
    const fileTime = file.lastModified ? Math.floor(file.lastModified / 1000) : now
    const taken = exif && exif > 0 && exif <= now + 86400 ? exif : Math.min(fileTime, now)
    return { full, thumb, taken }
  } finally {
    URL.revokeObjectURL(img.src)
  }
}
