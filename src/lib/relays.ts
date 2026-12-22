// リレーとの通信。共通部品：nostr-tools の SimplePool（メッセージ・リレー・カレンダーと同じ）。
// 読むときは REQ と CLOSE だけ。署名して送るのは、人が押したときだけ。

import { SimplePool } from 'nostr-tools/pool'
import type { Event, Filter } from 'nostr-tools'

/** プロフィールと関係リストを探すアグリゲーター（オーナーの指定、foundation.family）。 */
export const AGGREGATORS = [
  'wss://directory.yabu.me',
  'wss://yabu.me',
  'wss://purplepag.es',
  'wss://user.kindpag.es',
  'wss://indexer.coracle.social',
]
/** 取れないときの代わりと、受信用のリレー（kind:10050）が空のときの候補。 */
export const FALLBACK = 'wss://yabu.me'

export const pool = new SimplePool({ enablePing: true, enableReconnect: true })

const uniq = (xs: string[]) => [...new Set(xs)]

export async function query(relays: string[], filter: Filter, maxWait = 5000): Promise<Event[]> {
  const targets = uniq(relays)
  if (!targets.length) return []
  try {
    return await pool.querySync(targets, filter, { maxWait })
  } catch {
    return []
  }
}

/** 多いものは until を下げながら読む（1回の上限 PAGE、最大 pages 回）。 */
export async function queryAll(relays: string[], filter: Filter, pages = 8): Promise<Event[]> {
  const PAGE = 500
  const seen = new Map<string, Event>()
  let until: number | undefined
  for (let i = 0; i < pages; i++) {
    const batch = await query(relays, { ...filter, limit: PAGE, ...(until ? { until } : {}) })
    let oldest = Infinity
    let fresh = 0
    for (const e of batch) {
      if (!seen.has(e.id)) fresh++
      seen.set(e.id, e)
      oldest = Math.min(oldest, e.created_at)
    }
    if (batch.length < PAGE || !fresh || !Number.isFinite(oldest)) break
    until = oldest
  }
  return [...seen.values()]
}

/** 送る。OK true を返したリレーの一覧。timeoutMs のあいだ返らなければ、そこまでの分。 */
export async function publish(relays: string[], event: Event, timeoutMs = 12000): Promise<string[]> {
  const targets = uniq(relays)
  if (!targets.length) return []
  const ok: string[] = []
  const ps = pool.publish(targets, event, { maxWait: timeoutMs })
  await Promise.race([
    Promise.allSettled(ps.map((p, i) => p.then(() => void ok.push(targets[i]!)))),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ])
  return ok
}
