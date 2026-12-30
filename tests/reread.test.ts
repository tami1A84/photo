// 開き直したとき・戻ってきたときの読み方：前に読んだところから続きだけを読んでも、並ぶ写真は変わらない
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { matchFilter } from 'nostr-tools'
import type { Event, Filter } from 'nostr-tools'

const sk = generateSecretKey()
const ME = getPublicKey(sk)
const NOW = Math.floor(Date.now() / 1000)
const DAY = 86400
const R1 = 'wss://r1.example'
const YABU = 'wss://yabu.me'

const world = vi.hoisted(() => ({
  relays: new Map<string, unknown>(),
  asked: [] as unknown[],
  down: new Set<string>(),
  disk: new Map<string, unknown>(),
  failDecrypt: false,
  cancel: false,
}))
const relays = world.relays as Map<string, Event[]>
const asked = world.asked as { url: string; filter: Filter }[]

vi.mock('../src/lib/keys', () => ({ currentPubkey: () => ME, sign: async () => null, openOwn: async (s: string) => s, keys: {} }))
vi.mock('../src/lib/unlock', () => ({
  ensureKey: async () => {},
  isWarm: () => true,
  markWarm: () => {},
  onNextTouch: () => {},
  settled: async () => {},
  unlock: async () => {},
  selfEncrypt: async (s: string) => s,
  selfDecrypt: async (s: string) => {
    if (world.cancel) throw Object.assign(new Error('cancel'), { name: 'NotAllowedError' })
    if (world.failDecrypt) throw new Error('broken')
    return s
  },
}))
vi.mock('../src/lib/db', () => ({
  openDb: async () => ({}),
  dropDb: async () => world.disk.clear(),
  db: {
    get: async (_: string, key: string) => structuredClone(world.disk.get(key)),
    put: async (store: string, key: string, v: unknown) => (world.disk.set(store === 'records' ? `records:${key}` : key, structuredClone(v)), true),
    putAll: async (_: string, rows: [string, unknown][]) => rows.forEach(([key, v]) => world.disk.set(key, structuredClone(v))),
    all: async () => [...world.disk].filter(([k]) => k.startsWith('records:')).map(([, v]) => structuredClone(v)),
  },
}))
vi.mock('../src/lib/relays', async (orig) => {
  const real = await orig<typeof import('../src/lib/relays')>()
  const at = (url: string, f: Filter) => ((world.relays.get(url) ?? []) as Event[]).filter((e) => matchFilter(f, e))
  const many = async (urls: string[], f: Filter) => [...new Map(urls.flatMap((u) => (world.down.has(u) ? [] : at(u, f))).map((e) => [e.id, e])).values()]
  return {
    ...real,
    query: many,
    queryAll: many,
    readOne: async (url: string, f: Filter) => {
      world.asked.push({ url, filter: f })
      const events = world.down.has(url) ? [] : at(url, f)
      return { events, count: events.length, done: !world.down.has(url) }
    },
  }
})

const store = await import('../src/lib/store')
const { state } = store
const settle = () => new Promise((r) => setTimeout(r, 20))
const sign = (kind: number, created_at: number, tags: string[][] = [], content = '') => finalizeEvent({ kind, created_at, tags, content }, sk)
const post = (n: number, at: number) => sign(1, at, [], `https://img.example/${n}.jpg`)
const put = (e: Event, ...urls: string[]) => {
  for (const u of urls.length ? urls : [R1, YABU]) relays.set(u, [...(relays.get(u) ?? []), e])
  return e
}
const urls = () => [...state.posted.values()].map((p) => p.photo.src!.match(/(\d+)\.jpg/)![1]).sort()
const sinceOf = (kind: number, url = R1) => asked.filter((a) => a.url === url && a.filter.kinds?.includes(kind)).at(-1)?.filter.since
async function reload() {
  asked.length = 0
  await store.load()
  await settle()
}
/** アプリを閉じて開き直す（端末の保存は残る） */
async function reopen() {
  const disk = new Map(world.disk)
  await store.signOutAndForget(ME)
  for (const [k, v] of disk) world.disk.set(k, v)
  await store.start(ME)
  await reload()
}
const list = (...rs: string[]) => sign(10002, NOW - 300 * DAY + rs.length, rs.map((r) => ['r', r]))

beforeEach(async () => {
  vi.stubGlobal('indexedDB', {})
  relays.clear()
  world.down.clear()
  world.failDecrypt = world.cancel = false
  await store.signOutAndForget(ME)
  put(list(R1), YABU)
  await store.start(ME)
})

describe('投稿した写真', () => {
  it('開き直しても、続きだけを読み、前の写真は残る。新しい投稿は足し、消した投稿は外す', async () => {
    const old = put(post(1, NOW - 90 * DAY))
    put(post(2, NOW - 5 * DAY))
    await reload()
    expect(sinceOf(1)).toBe(undefined)
    put(post(3, NOW - 20))
    put(sign(5, NOW - 10, [['e', old.id]]))
    await reopen()
    expect(sinceOf(1)).toBe(NOW - 7 * DAY)
    expect(urls()).toEqual(['2', '3'])
  })

  it('前に消した投稿は、足したリレーが返しても出ない。足したリレーは、まるごと読む', async () => {
    const gone = put(post(1, NOW - 90 * DAY))
    put(sign(5, NOW - 80 * DAY, [['e', gone.id]]))
    put(post(2, NOW - 5 * DAY))
    await reload()
    put(gone, 'wss://r2.example')
    put(post(4, NOW - 200 * DAY), 'wss://r2.example')
    put(list(R1, 'wss://r2.example'), YABU)
    await reopen()
    expect(sinceOf(1, 'wss://r2.example')).toBe(undefined)
    expect(urls()).toEqual(['2', '4'])
  })

  it('返事のなかったリレーは進めない。写真は減らず、次に続きから読む', async () => {
    put(post(1, NOW - 30 * DAY), R1)
    put(post(2, NOW - 20 * DAY), YABU)
    await reload()
    world.down.add(R1)
    put(post(3, NOW - 10), R1)
    await reopen()
    expect(urls()).toEqual(['1', '2'])
    world.down.clear()
    await reopen()
    expect(sinceOf(1)).toBe(NOW - 32 * DAY)
    expect(urls()).toEqual(['1', '2', '3'])
  })

  it('端末の保存がないとき・サインアウトのあとは、まるごと読む', async () => {
    put(post(1, NOW - 90 * DAY))
    await reload()
    world.disk.delete('posted')
    await reopen()
    expect([sinceOf(1), urls()]).toEqual([undefined, ['1']])
    await store.signOutAndForget(ME)
    expect(world.disk.size).toBe(0)
    await store.start(ME)
    await reload()
    expect([sinceOf(1), urls()]).toEqual([undefined, ['1']])
  })
})

it('ライブラリとアルバムの写真も、開き直して残り、あとで消した写真は外れる', async () => {
  const coord = `30006:${ME}:trip`
  const file = (n: number, at: number, ...a: string[][]) => sign(1063, at, [['url', `https://img.example/${n}.jpg`], ['m', 'image/jpeg'], ['x', String(n).repeat(64)], ...a])
  put(sign(30006, NOW - 60 * DAY, [['d', 'trip'], ['title', '旅行'], ['L', 'xyz.atwig.photo'], ['l', 'album', 'xyz.atwig.photo']]))
  const [a, b] = [put(file(1, NOW - 50 * DAY)), put(file(2, NOW - 40 * DAY, ['a', coord]))]
  put(file(3, NOW - 30 * DAY, ['a', coord]))
  await reload()
  put(sign(5, NOW - 10, [['e', a.id], ['e', b.id], ['k', '1063']]))
  put(file(4, NOW - 5))
  await reopen()
  expect(sinceOf(1063)).toBeGreaterThan(NOW - 60 * DAY)
  expect([...state.files.values()].map((f) => f.photo.src)).toEqual(['https://img.example/4.jpg'])
  expect([...state.albums.values()].map((x) => [x.def!.name, x.items.size])).toEqual([['旅行', 1]])
})

describe('前の暗号化した記録', () => {
  const blob = { x: 'a'.repeat(64), size: 1, key: 'b'.repeat(64), iv: 'c'.repeat(24), type: 'image/jpeg', w: 1, h: 1 }
  const record = () => sign(30078, NOW - 90 * DAY, [['d', `photo.atwig.xyz:lib:${'d'.repeat(32)}`]], JSON.stringify({ full: blob, thumb: blob, servers: ['https://s.example'], taken: 5, added: 5 }))

  it('開いて保存できたら、続きだけを読む', async () => {
    put(record())
    await reload()
    expect(state.lib.size).toBe(1)
    await reopen()
    expect([state.lib.size, sinceOf(30078)]).toEqual([1, NOW - 92 * DAY])
  })

  it('Face ID を閉じたとき・開けなかったときは進めず、次もまるごと読む', async () => {
    put(record())
    for (const why of ['cancel', 'failDecrypt'] as const) {
      world[why] = true
      await reopen()
      expect(state.lib.size).toBe(0)
      world[why] = false
      await reopen()
      expect([state.lib.size, sinceOf(30078)]).toEqual([1, undefined])
      world.disk.clear()
    }
  })
})
