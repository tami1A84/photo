// 端末に残す写真（共通部品 pictures）：取り直すのは1週間に1回だけ。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PICTURES, PICTURE_OLD_MS, PICTURES, dropPicture, forgetPictures, keepPicture } from '../src/lib/pictures'

const A = 'https://img.example/a.png'
const stores = new Map<string, Map<string, { text(): Promise<string> }>>()
let asked: string[] = []
let now = 0

const full = (key: string) => new URL(key, 'https://app.example').href
const open = async (name: string) => {
  if (!stores.has(name)) stores.set(name, new Map())
  const m = stores.get(name)!
  return {
    match: async (key: string) => m.get(full(key)),
    put: async (key: string, value: { text(): Promise<string> }) => {
      m.delete(full(key))
      m.set(full(key), value)
    },
    delete: async (key: string | { url: string }) => m.delete(full(typeof key === 'string' ? key : key.url)),
    keys: async () => [...m.keys()].map((url) => ({ url })),
  }
}
const held = () => [...(stores.get(PICTURES)?.keys() ?? [])].filter((url) => url.startsWith('https://img.example/'))
/** 一覧を書き終えてから、開き直す（この起動の覚えを捨てる。キャッシュは残る） */
const reopen = async () => {
  await new Promise((r) => setTimeout(r, 20))
  const saved = stores.get(PICTURES)
  await forgetPictures()
  if (saved) stores.set(PICTURES, saved)
}

beforeEach(async () => {
  now = Date.UTC(2026, 11, 31)
  vi.stubGlobal('caches', { open, delete: async (name: string) => stores.delete(name) })
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url)
    return { type: 'opaque', ok: false, text: async () => '' }
  })
  const real = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (f: () => void, ms: number) => real(f, ms === 500 ? 1 : ms))
  const Time = Date
  vi.stubGlobal('Date', class extends Time { static override now = () => now })
  await forgetPictures()
  asked = []
})
afterEach(() => vi.unstubAllGlobals())

describe('写真の取り直し', () => {
  it('1週間のあいだは、開き直しても取りに行かない。1週間たったら1回だけ取る', async () => {
    await keepPicture(A)
    expect(asked).toEqual([A])
    await reopen()
    now += PICTURE_OLD_MS - 1
    await keepPicture(A)
    expect(asked).toHaveLength(1)
    await reopen()
    now += 1
    await keepPicture(A)
    await keepPicture(A)
    expect(asked).toHaveLength(2)
    await reopen()
    await keepPicture(A)
    expect(asked).toHaveLength(2)
  })

  it('前の版で保存した写真（時刻がない）は、1回だけ取り直す', async () => {
    await (await open(PICTURES)).put(A, { text: async () => '' })
    await keepPicture(A)
    await reopen()
    await keepPicture(A)
    expect(asked).toHaveLength(1)
  })

  it('壊れていて消した写真は、次に表示できたときに取る', async () => {
    await keepPicture(A)
    await dropPicture(A)
    expect(held()).toEqual([])
    await keepPicture(A)
    expect(asked).toHaveLength(2)
    expect(held()).toEqual([A])
  })

  it('時計が戻っていたら、取り直す', async () => {
    await keepPicture(A)
    await reopen()
    now -= 1000
    await keepPicture(A)
    expect(asked).toHaveLength(2)
  })

  it('上限を超えたら古い写真から消し、時刻の一覧は残す', async () => {
    for (let i = 0; i < MAX_PICTURES + 2; i++) await keepPicture(`https://img.example/${i}.png`)
    expect(held()).toHaveLength(MAX_PICTURES)
    expect(held()).not.toContain('https://img.example/0.png')
    await reopen()
    asked = []
    await keepPicture('https://img.example/5.png')
    expect(asked).toEqual([])
  })

  it('サインアウトで、写真も時刻も消える。サインアウトの前に始めた保存は、入れない', async () => {
    const going = keepPicture(A)
    await forgetPictures()
    await going
    await new Promise((r) => setTimeout(r, 20))
    expect(held()).toEqual([])
    await keepPicture(A)
    await new Promise((r) => setTimeout(r, 20))
    await forgetPictures()
    expect(stores.has(PICTURES)).toBe(false)
  })

  it('使えない URL は、何もしない', async () => {
    for (const url of ['', 'http://img.example/a.png', 'https://']) {
      await keepPicture(url)
      await dropPicture(url)
    }
    expect(asked).toEqual([])
  })
})
