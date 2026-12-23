// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { composeLoop, musicChunk } from '../src/lib/music'
import { placeOf, videoSize, zoomAt, FADE_S, SLIDE_S } from '../src/lib/video'
import { FADE_MS, SLIDE_MS } from '../src/ui/memory'

describe('メモリーの曲', () => {
  const loop = composeLoop(8000)

  it('約27秒の繰り返し。音が割れず、左右があり、継ぎ目が跳ねない', () => {
    expect(loop.left.length / loop.sampleRate).toBeCloseTo(26.67, 1)
    let peak = 0
    for (const ch of [loop.left, loop.right]) for (const v of ch) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeGreaterThan(0.5)
    expect(peak).toBeLessThanOrEqual(0.601)
    expect(loop.left).not.toEqual(loop.right)
    expect(Math.abs(loop.left[0]! - loop.left.at(-1)!)).toBeLessThan(0.1)
  })

  it('曲より長くても繰り返し、頭は小さく入り、終わりは消える', () => {
    const total = loop.sampleRate * 40
    const head = musicChunk(loop, 0, 10, total)
    expect(head[0]).toBeCloseTo(0)
    const tail = musicChunk(loop, total - 10, 10, total)
    expect(Math.max(...tail.map(Math.abs))).toBeLessThan(0.001)
    const again = musicChunk(loop, loop.left.length + 12000, 4, total)
    expect([...again.slice(0, 4)]).toEqual([...loop.left.slice(12000, 16000).slice(0, 4)])
  })
})

describe('メモリーの動画', () => {
  it('流す画面と同じ時間で、画面の向きの大きさ', () => {
    expect(SLIDE_S * 1000).toBe(SLIDE_MS)
    expect(FADE_S * 1000).toBe(FADE_MS)
    expect(videoSize(true)).toEqual({ width: 1080, height: 1920 })
    expect(videoSize(false)).toEqual({ width: 1920, height: 1080 })
  })

  it('同じ向きの写真は画面いっぱい、違う向きは全体', () => {
    const tall = placeOf(3000, 4000, 1080, 1920)
    expect(tall.h).toBeCloseTo(1920)
    expect(tall.w).toBeGreaterThan(1080)
    const wide = placeOf(4000, 3000, 1080, 1920)
    expect(wide.w).toBeCloseTo(1080)
    expect(wide.h).toBeCloseTo(810)
    expect(wide.y).toBeCloseTo(555)
  })

  it('1枚ごとに、寄る向きが変わる', () => {
    expect(zoomAt(0, 0)).toBe(1)
    expect(zoomAt(0, 10)).toBeCloseTo(1.08)
    expect(zoomAt(1, 0)).toBeCloseTo(1.08)
    expect(zoomAt(1, 10)).toBe(1)
  })
})
