// メモリー：一年を振り返る。撮った（投稿した）日時と、お気に入りだけで選ぶ。写真の中身は読まない（pattern.memory）。
// 端末の中だけで組み立てて、何も書かない・送らない。

import type { Item } from './store'

/** この枚数より少ない年は、メモリーにしない。 */
export const MEMORY_MIN = 3
/** 1つのメモリーで流す枚数の上限。 */
export const MEMORY_MAX = 30
/** 多い年は、お気に入りをここまで先に入れる（残りはほかの月から）。 */
const FAV_MAX = 20

export interface Memory {
  year: number
  /** 流す写真（古い順） */
  items: Item[]
  cover: Item
}

const yearOf = (i: Item) => new Date(i.photo.taken * 1000).getFullYear()
const monthOf = (i: Item) => new Date(i.photo.taken * 1000).getMonth()
const isFav = (i: Item) => i.scope === 'lib' && !!i.photo.fav
const byTime = (a: Item, b: Item) => a.photo.taken - b.photo.taken || a.photo.added - b.photo.added

/** 同じ写真を2回投稿したものは、1枚にする（お気に入りのほうを残す）。 */
function unique(items: Item[]): Item[] {
  const seen = new Map<string, Item>()
  for (const i of items) {
    const k = i.photo.src ?? i.photo.full.x
    const prev = seen.get(k)
    if (!prev || (isFav(i) && !isFav(prev))) seen.set(k, i)
  }
  return [...seen.values()]
}

/** 並びから、かたよらないように n 個を取る。 */
function spread<T>(list: T[], n: number): T[] {
  if (n >= list.length) return list
  return Array.from({ length: Math.max(0, n) }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]!)
}

/** お気に入りを先に、残りは月ごとに順番に配って、一年にわたるように選ぶ。 */
export function highlights(items: Item[], max = MEMORY_MAX): Item[] {
  const all = unique(items).sort(byTime)
  if (all.length <= max) return all
  const favs = spread(all.filter(isFav), Math.min(FAV_MAX, max))
  const picked = new Set<Item>(favs)

  const months = new Map<number, Item[]>()
  for (const i of all) {
    if (picked.has(i)) continue
    const m = monthOf(i)
    if (!months.has(m)) months.set(m, [])
    months.get(m)!.push(i)
  }
  const groups = [...months.values()]
  const quota = groups.map(() => 0)
  let left = max - picked.size
  while (left > 0) {
    const open = groups.map((_, k) => k).filter((k) => quota[k]! < groups[k]!.length)
    if (!open.length) break
    // 残りが月の数より少ないときは、一年のあいだに均して配る
    for (const k of spread(open, left)) {
      quota[k]!++
      left--
    }
  }
  groups.forEach((g, k) => spread(g, quota[k]!).forEach((i) => picked.add(i)))
  return [...picked].sort(byTime)
}

/** 写真のある年のメモリー（新しい年が先）。 */
export function memoriesOf(items: Item[]): Memory[] {
  const years = new Map<number, Item[]>()
  for (const i of items) {
    const y = yearOf(i)
    if (!years.has(y)) years.set(y, [])
    years.get(y)!.push(i)
  }
  const out: Memory[] = []
  for (const [year, list] of years) {
    if (unique(list).length < MEMORY_MIN) continue
    const picked = highlights(list)
    const cover = picked.find(isFav) ?? picked[Math.floor(picked.length / 2)]!
    out.push({ year, items: picked, cover })
  }
  return out.sort((a, b) => b.year - a.year)
}
