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
