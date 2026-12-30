// 前に読んだところより新しい分だけを読む（共通部品：写真・カレンダー・招待状で同じ中身。考え方はポストの places.js と同じ）。
// 開くたびに全部を読み直さないため。リレーと「読むもの」の組ごとに、どこまで読んだかを覚える。
// - at：そのリレーから届いた、いちばん新しいイベントの時刻（端末の時計ではない。先の日付のものは数えない）。
// - full：期間を付けずに、まるごと読んだ時刻。
// 進めるのは、リレーが最後まで返事（EOSE）をしたときだけ。つながらない・断られた・時間切れなら、次も同じところから読む。
// 記録は、読んだ中身と一緒に保存する（中身がないのに、続きだけを読まないように）。

import type { Event, Filter } from 'nostr-tools'
import { readOne } from './relays'

const HOUR = 3600
const DAY = 24 * HOUR
/** 続きを読むときに重ねる長さ。遅れてリレーに届いたものを拾う。 */
export const OVERLAP = 2 * DAY
/** まるごと読み直す間隔。重ねた長さより遅れて届いたものを拾う。自分のものは1週間、ほかの人のものは1日。 */
export const OWN_FULL = 7 * DAY
export const OTHERS_FULL = DAY
const PAGE = 500

export interface Place {
  at: number
  full: number
}
/** 「読むものの名前 リレー」→ どこまで読んだか */
export type Places = Map<string, Place>

export interface Ask {
  /** 読むものの名前。頼む条件が変わるときは、名前も変える（前の記録を使わないように） */
  name: string
  filter: Filter
  every: number
  /** 多いときに、何回まで続けて読むか（1回は filter.limit か 500 件） */
  pages?: number
  maxWait?: number
}

export interface Reading {
  events: Event[]
  /** 進んだ分の記録。events を取り込んでから、覚える */
  places: Places
  /** すべてのリレーが、まるごと、最後まで返事をしたか */
  whole: boolean
}

export const now = () => Math.floor(Date.now() / 1000)

async function readRelay(url: string, ask: Ask, since: number | undefined, held: (id: string) => Event | undefined, keep: (e: Event) => void) {
  const limit = ask.filter.limit ?? PAGE
  const got = new Map<string, Event>()
  let until: number | undefined
  for (let i = 0; i < (ask.pages ?? 1); i++) {
    const filter = { ...ask.filter, limit, ...(since !== undefined && { since }), ...(until !== undefined && { until }) }
    const { events, count, done } = await readOne(url, filter, { maxWait: ask.maxWait, held, keep })
    const before = got.size
    for (const e of events) got.set(e.id, e)
    if (!done) return { got, done: false }
    if (count < limit || got.size === before) return { got, done: true }
    until = Math.min(...events.map((e) => e.created_at))
  }
  // 続きの分が多すぎて届ききらなければ、進めない（まるごと読むときは、前からこの回数まで）
  return { got, done: since === undefined }
}

/** どのリレーからも、前に読んだところより新しい分だけを読む。held は、端末にある確かめ済みのイベント（署名を確かめ直さない）。 */
export async function readNew(urls: string[], ask: Ask, places: Places, held: (id: string) => Event | undefined = () => undefined): Promise<Reading> {
  const time = now()
  const all = new Map<string, Event>()
  const next: Places = new Map()
  let whole = urls.length > 0
  await Promise.all(
    [...new Set(urls)].map(async (url) => {
      const key = `${ask.name} ${url}`
      const p = places.get(key)
      // 初めて・まるごと読み直すころ・時計が戻って記録のほうが先になったときは、期間を付けない
      const place = p && p.at <= time && p.full <= time && time - p.full < ask.every ? p : null
      const { got, done } = await readRelay(url, ask, place ? Math.max(0, place.at - OVERLAP) : undefined, (id) => all.get(id) ?? held(id), (e) => all.set(e.id, e))
      for (const e of got.values()) all.set(e.id, e)
      if (!done || place) whole = false
      if (!done) return
      const at = Math.max(place?.at ?? 0, ...[...got.values()].map((e) => e.created_at).filter((t) => t <= time))
      if (at > 0) next.set(key, { at, full: place?.full ?? time })
    }),
  )
  return { events: [...all.values()], places: next, whole }
}

/** 保存する形。もう使わない、古い記録は捨てる。 */
export const packPlaces = (places: Places): [string, number, number][] =>
  [...places].filter(([, p]) => now() - p.full < OWN_FULL).map(([key, p]) => [key, p.at, p.full])

/** 保存から読む。形の違うものは捨てる（まるごと読み直す）。 */
export function unpackPlaces(v: unknown): Places {
  const time = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0
  const rows = Array.isArray(v) ? v.filter((r) => Array.isArray(r) && typeof r[0] === 'string' && time(r[1]) && time(r[2])) : []
  return new Map(rows.map(([key, at, full]: [string, number, number]) => [key, { at, full }]))
}
