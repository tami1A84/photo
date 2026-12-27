import { describe, expect, it } from 'vitest'
import { fitFull, fitThumb, FULL_SIDE, MAX_PIXELS, THUMB_SIDE } from '../src/lib/image'

describe('描き直す大きさ', () => {
  it('iPhone の写真はそのまま', () => {
    expect(fitFull(4032, 3024)).toEqual({ w: 4032, h: 3024 })
  })
  it('長い辺と面積の上限に収める。拡大しない', () => {
    const big = fitFull(8000, 6000)
    expect(Math.max(big.w, big.h)).toBeLessThanOrEqual(FULL_SIDE)
    expect(big.w * big.h).toBeLessThanOrEqual(MAX_PIXELS)
    expect(fitFull(100, 50)).toEqual({ w: 100, h: 50 })
  })
  it('並べる写真は短い辺をそろえる', () => {
    expect(Math.min(...Object.values(fitThumb(4032, 3024)))).toBe(THUMB_SIDE)
    expect(fitThumb(200, 100)).toEqual({ w: 200, h: 100 })
  })
})

describe('読めない HEIC', () => {
  it('種類・名前・ファイルの頭で HEIC とわかる。JPEG は違う', async () => {
    const { isHeic } = await import('../src/lib/image')
    const ftyp = (brand: string) => new Uint8Array([0, 0, 0, 24, ...[...`ftyp${brand}`].map((c) => c.charCodeAt(0)), 0, 0, 0, 0])
    expect(await isHeic(new File([new Uint8Array(4)], 'IMG_0001.HEIC', { type: '' }))).toBe(true)
    expect(await isHeic(new File([new Uint8Array(4)], 'a', { type: 'image/heif' }))).toBe(true)
    // Linux では種類が空で、名前も変わっていることがある
    expect(await isHeic(new File([ftyp('heic')], 'photo', { type: '' }))).toBe(true)
    expect(await isHeic(new File([ftyp('mif1')], 'photo', { type: '' }))).toBe(true)
    expect(await isHeic(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], 'a.jpg', { type: 'image/jpeg' }))).toBe(false)
  })
})
