// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { composeScore, MELODY, musicChunk } from '../src/lib/music'
import { placeOf, videoSize, zoomAt, FADE_S, SLIDE_S } from '../src/lib/video'
import { FADE_MS, SLIDE_MS } from '../src/ui/memory'

describe('メモリーの曲', () => {
  const rate = 8000
  const score = composeScore(rate)
  const loud = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

  it('和音は32秒の繰り返しで、継ぎ目が跳ねない。鈴は@twigの8音と締め', () => {
    expect(score.pad.left.length / rate).toBe(32)
    expect(Math.abs(score.pad.left[0]! - score.pad.left.at(-1)!)).toBeLessThan(0.1)
    expect(score.bells).toHaveLength(MELODY.length)
    expect(MELODY.slice(0, 4)).toEqual([74, 76, 81, 88])
    expect(loud(score.closing.left.slice(-10))).toBeLessThan(0.001)
  })

  it('30枚分でも音が割れず、4秒ごとに次の音が鳴り、頭は入り、終わりは消える', () => {
    const total = rate * 120
    const all = musicChunk(score, 0, total, total, 29)
    expect(loud(all)).toBeGreaterThan(0.2)
    expect(loud(all)).toBeLessThan(0.95)
    expect(all[0]).toBeCloseTo(0)
    expect(loud(all.slice(total - 10, total))).toBeLessThan(0.001)
    // 2枚目の頭で、鈴が足される
    const beat = (k: number) => musicChunk(score, rate * 4 * k, 800, total, 29).slice(0, 800)
    const pad = score.pad.left.slice(rate * 4, rate * 4 + 800)
    expect(loud(beat(1).map((v, i) => v - pad[i]!))).toBeGreaterThan(0.1)
  })

  it('区切って作っても、続けて作ったものと同じ', () => {
    const total = rate * 12
    const whole = musicChunk(score, 0, total, total, 2)
    const part = musicChunk(score, rate * 4, rate * 4, total, 2)
    expect([...part.slice(0, 100)]).toEqual([...whole.slice(rate * 4, rate * 4 + 100)])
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
