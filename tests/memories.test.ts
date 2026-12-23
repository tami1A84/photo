import { describe, expect, it } from 'vitest'
import { highlights, memoriesOf, MEMORY_MAX } from '../src/lib/memories'
import type { Item } from '../src/lib/store'

let n = 0
function item(y: number, m: number, d: number, extra: { fav?: boolean; src?: string } = {}): Item {
  const id = (++n).toString(16).padStart(32, '0')
  const taken = Math.floor(new Date(y, m - 1, d, 12).getTime() / 1000)
  const ref = { x: id.padEnd(64, '0'), size: 1, key: 'k', iv: 'i', type: 'image/jpeg', w: 4, h: 3 }
  return { scope: 'lib', id, coord: id, author: 'a', photo: { full: ref, thumb: ref, servers: [], taken, added: taken, ...extra }, at: taken }
}

describe('メモリー', () => {
  it('年ごとに分けて、新しい年を先に。3枚ない年は出さない', () => {
    const list = [item(2025, 1, 1), item(2025, 6, 1), item(2025, 12, 31), item(2026, 3, 1), item(2026, 2, 1), item(2026, 4, 1), item(2024, 5, 5)]
    const got = memoriesOf(list)
    expect(got.map((m) => m.year)).toEqual([2026, 2025])
    expect(got[0]!.items.map((i) => new Date(i.photo.taken * 1000).getMonth())).toEqual([1, 2, 3])
  })

  it('多い年は上限まで、古い順で、どの月も入る', () => {
    const list: Item[] = []
    for (let m = 1; m <= 12; m++) for (let d = 1; d <= (m === 8 ? 28 : 5); d++) list.push(item(2026, m, d))
    const got = highlights(list)
    expect(got).toHaveLength(MEMORY_MAX)
    expect(new Set(got.map((i) => new Date(i.photo.taken * 1000).getMonth())).size).toBe(12)
    expect([...got].sort((a, b) => a.photo.taken - b.photo.taken)).toEqual(got)
  })

  it('上限が月の数より少なくても、一年の前と後ろの両方から取る', () => {
    const list: Item[] = []
    for (let m = 1; m <= 12; m++) list.push(item(2026, m, 1), item(2026, m, 2))
    const months = highlights(list, 4).map((i) => new Date(i.photo.taken * 1000).getMonth())
    expect(months).toHaveLength(4)
    expect(months[0]).toBeLessThan(3)
    expect(months[3]).toBeGreaterThan(8)
  })

  it('お気に入りを先に入れて、表紙にする。同じ写真は1枚', () => {
    const list: Item[] = []
    for (let d = 1; d <= 28; d++) list.push(item(2026, 1, d), item(2026, 2, d))
    const fav = item(2026, 7, 7, { fav: true })
    list.push(fav)
    const [m] = memoriesOf(list)
    expect(m!.items).toContain(fav)
    expect(m!.cover).toBe(fav)
    const same = [item(2026, 1, 1, { src: 'https://x.example/a.jpg' }), item(2026, 1, 2, { src: 'https://x.example/a.jpg' }), item(2026, 1, 3)]
    expect(highlights(same)).toHaveLength(2)
    expect(memoriesOf(same)).toEqual([])
  })
})
