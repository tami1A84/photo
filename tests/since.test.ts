// 前に読んだところより新しい分だけを読む（since）：どこまで進めるか、いつまるごと読むか、取りこぼさないか
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event, Filter } from 'nostr-tools'

const NOW = Math.floor(Date.now() / 1000)
const DAY = 86400
const A = 'wss://a.example'
const B = 'wss://b.example'
const ME = 'a'.repeat(64)

interface Relay {
  events: Event[]
  /** 返事をしない・つながらない */
  down?: boolean
}
const world = vi.hoisted(() => ({ relays: new Map<string, unknown>(), asked: [] as { url: string; filter: unknown }[], held: [] as string[] }))
const relays = world.relays as Map<string, Relay>
const asked = world.asked as { url: string; filter: Filter }[]

vi.mock('../src/lib/relays', () => ({
  readOne: async (url: string, f: Filter, { held }: { held?: (id: string) => Event | undefined }) => {
    world.asked.push({ url, filter: f })
    const r = world.relays.get(url) as Relay | undefined
    if (!r) return { events: [], count: 0, done: false }
    const events = r.events
      .filter((e) => (!f.since || e.created_at >= f.since) && (!f.until || e.created_at <= f.until))
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, f.limit)
    for (const e of events) if (held?.(e.id)) world.held.push(e.id)
    return { events, count: events.length, done: !r.down }
  },
}))

import { OTHERS_FULL, OVERLAP, OWN_FULL, packPlaces, readNew, unpackPlaces, type Ask, type Places } from '../src/lib/since'

let n = 0
const note = (created_at: number): Event => ({ id: (++n).toString(16).padStart(64, '0'), pubkey: ME, kind: 1, created_at, tags: [], content: '', sig: '' })
const ask: Ask = { name: 'notes', filter: { kinds: [1], authors: [ME] }, every: OWN_FULL, pages: 8 }
const times = (events: Event[]) => events.map((e) => e.created_at).sort()

beforeEach(() => {
  relays.clear()
  asked.length = world.held.length = 0
})

describe('続きだけを読む', () => {
  it('初めてはまるごと。次からは、そのリレーから届いたいちばん新しいものの2日前から', async () => {
    relays.set(A, { events: [note(NOW - 100 * DAY), note(NOW - 5 * DAY)] })
    const places: Places = new Map()
    const first = await readNew([A], ask, places)
    expect([first.events.length, first.whole, asked[0]!.filter.since]).toEqual([2, true, undefined])
    expect(first.places.get(`notes ${A}`)!.at).toBe(NOW - 5 * DAY)
    expect(places.size).toBe(0) // 取り込むまで、進めない
    relays.get(A)!.events.push(note(NOW - 6 * DAY), note(NOW - 10))
    const next = await readNew([A], ask, first.places)
    expect(asked[1]!.filter.since).toBe(NOW - 5 * DAY - OVERLAP)
    expect(times(next.events)).toEqual([NOW - 6 * DAY, NOW - 5 * DAY, NOW - 10]) // 遅れて届いた、少し古いものも
    expect(next.whole).toBe(false)
    expect(next.places.get(`notes ${A}`)).toEqual({ at: NOW - 10, full: first.places.get(`notes ${A}`)!.full })
  })

  it('返事が最後まで来なかったリレーは進めない。次に、前と同じところから読む', async () => {
    const places: Places = new Map([[`notes ${A}`, { at: NOW - 20 * DAY, full: NOW - DAY }]])
    relays.set(A, { events: [note(NOW - 10)], down: true })
    const cut = await readNew([A], ask, places)
    expect([cut.events.length, cut.places.size, cut.whole]).toEqual([1, 0, false])
    expect((await readNew(['wss://gone.example'], ask, places)).places.size).toBe(0)
    relays.get(A)!.down = false
    await readNew([A], ask, places)
    expect(asked.at(-1)!.filter.since).toBe(NOW - 20 * DAY - OVERLAP)
  })

  it('リレーごとに覚える。足したリレーと、名前の違うものは、まるごと読む', async () => {
    relays.set(A, { events: [note(NOW - 10)] })
    relays.set(B, { events: [note(NOW - 300 * DAY)] })
    const { places } = await readNew([A], ask, new Map())
    const both = await readNew([A, B], ask, places)
    expect(asked.find((x) => x.url === B)!.filter.since).toBe(undefined)
    expect([both.events.length, both.whole]).toEqual([2, false])
    asked.length = 0
    await readNew([A], { ...ask, name: 'likes' }, places)
    expect(asked[0]!.filter.since).toBe(undefined)
  })

  it('決めた間隔で、まるごと読み直す。時計が戻ったときと、先の日付のものだけのときも', async () => {
    relays.set(A, { events: [note(NOW - 400 * DAY), note(NOW - 10)] })
    const since = async (at: number, full: number, every: number) => {
      asked.length = 0
      const r = await readNew([A], { ...ask, every }, new Map([[`notes ${A}`, { at, full }]]))
      return [asked[0]!.filter.since !== undefined, r.whole]
    }
    expect(await since(NOW - 10, NOW - OTHERS_FULL + 60, OTHERS_FULL)).toEqual([true, false])
    expect(await since(NOW - 10, NOW - OTHERS_FULL - 60, OTHERS_FULL)).toEqual([false, true])
    expect(await since(NOW - 10, NOW - OTHERS_FULL - 60, OWN_FULL)).toEqual([true, false])
    expect(await since(NOW + DAY, NOW - 60, OWN_FULL)).toEqual([false, true])
    expect(await since(NOW - 10, NOW + DAY, OWN_FULL)).toEqual([false, true])
    relays.set(A, { events: [note(NOW + 9 * DAY)] })
    expect((await readNew([A], ask, new Map())).places.size).toBe(0)
  })

  it('多いときは続けて読む。続きの分が届ききらなければ、進めない', async () => {
    relays.set(A, { events: Array.from({ length: 25 }, (_, i) => note(NOW - i * 60)) })
    const small = { ...ask, filter: { ...ask.filter, limit: 10 } }
    const all = await readNew([A], small, new Map())
    expect(new Set(all.events.map((e) => e.id)).size).toBe(25)
    const places: Places = new Map([[`notes ${A}`, { at: NOW - 3 * DAY, full: NOW - 60 }]])
    expect((await readNew([A], { ...small, pages: 2 }, places)).places.size).toBe(0)
    expect((await readNew([A], { ...small, pages: 4 }, places)).places.size).toBe(1)
  })

  it('端末にあるものと、ほかのリレーから届いたものは、手元のものを使う', async () => {
    const e = note(NOW - 10)
    relays.set(A, { events: [e] })
    await readNew([A], ask, new Map(), (id) => (id === e.id ? e : undefined))
    expect(world.held).toEqual([e.id])
  })
})

it('保存の形：そのまま戻り、壊れたものと、もう使わない古いものは捨てる', () => {
  const places: Places = new Map([
    [`notes ${A}`, { at: NOW - 10, full: NOW - 20 }],
    [`notes ${B}`, { at: NOW - 10, full: NOW - OWN_FULL - 1 }],
  ])
  const kept = unpackPlaces(JSON.parse(JSON.stringify(packPlaces(places))))
  expect([...kept]).toEqual([[`notes ${A}`, { at: NOW - 10, full: NOW - 20 }]])
  for (const bad of [null, {}, [1], [['x', 'y', 1]], [['x', 1]]]) expect(unpackPlaces(bad).size).toBe(0)
})
