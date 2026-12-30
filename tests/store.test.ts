// @vitest-environment happy-dom
// 写真を足す・アルバムを作る流れ。にせのリレーと写真のサーバーで、外へ出るものをすべて見る。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import type { Event, EventTemplate, Filter } from 'nostr-tools'
import { matchFilter } from 'nostr-tools'

const sk = generateSecretKey()
const ME = getPublicKey(sk)
const world = vi.hoisted(() => ({ relay: [] as unknown[], sent: [] as unknown[], puts: [] as { url: string; type: string; body: string }[], deletes: [] as string[], signs: 0, other: false }))
const relay = world.relay as Event[]
const sent = world.sent as Event[]

vi.mock('../src/lib/keys', () => ({
  currentPubkey: () => ME,
  sign: async (t: EventTemplate) => (world.signs++, finalizeEvent(t, sk)),
  openOwn: async (s: string) => s,
  keys: { nip44Encrypt: async (_: string, t: string) => t, nip44Decrypt: async (_: string, t: string) => t },
}))
vi.mock('../src/lib/signer', async (orig) => ({
  ...(await orig<typeof import('../src/lib/signer')>()),
  otherPubkey: () => (world.other ? ME : null),
}))
vi.mock('../src/lib/relays', async (orig) => {
  const read = async (_: string[], f: Filter) => relay.filter((e) => matchFilter(f, e))
  return {
    ...(await orig<typeof import('../src/lib/relays')>()),
    query: read,
    queryAll: read,
    readOne: async (_: string, f: Filter) => ({ events: relay.filter((e) => matchFilter(f, e)), count: 0, done: true }),
    publish: async (relays: string[], e: Event) => (sent.push(e), relay.push(e), relays),
  }
})
vi.mock('../src/lib/image', () => ({
  prepare: async () => ({
    full: { bytes: new TextEncoder().encode('大きい写真'), type: 'image/jpeg', w: 400, h: 300 },
    thumb: { bytes: new TextEncoder().encode('小さい写真'), type: 'image/jpeg', w: 40, h: 30 },
  }),
}))

const store = await import('../src/lib/store')
const { state } = store
const settle = () => new Promise((r) => setTimeout(r, 20))
const photo = () => new File([new Uint8Array([1])], 'IMG_0001.HEIC', { type: 'image/heic' })

beforeEach(async () => {
  relay.length = sent.length = world.puts.length = world.deletes.length = 0
  // 端末の保存は使わない（消すところだけ）
  vi.stubGlobal('indexedDB', {
    deleteDatabase: () => {
      const req: { onsuccess?: () => void } = {}
      queueMicrotask(() => req.onsuccess?.())
      return req
    },
  })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'DELETE') return world.deletes.push(url), new Response('')
    const bytes = init!.body as Uint8Array
    world.puts.push({ url, type: (init!.headers as Record<string, string>)['Content-Type']!, body: new TextDecoder().decode(bytes) })
    const x = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('')
    return new Response(JSON.stringify({ sha256: x }))
  })
  await store.signOutAndForget(ME)
  state.me = ME
  state.servers = ['https://s.example']
  world.signs = 0
  world.other = false
})

describe('ライブラリに足す', () => {
  it('「追加」を押すまで何も送らない。押すと、公開の写真として送る', async () => {
    store.addPhotos([photo()], 'lib')
    await settle()
    expect(store.waitingCount()).toBe(1)
    expect([world.puts, sent]).toEqual([[], []])
    await store.confirmSend()
    expect(world.puts.map((p) => [p.type, p.body])).toEqual([['image/jpeg', '小さい写真'], ['image/jpeg', '大きい写真']])
    expect(sent.map((e) => e.kind)).toEqual([1063])
    expect(JSON.stringify(sent)).not.toContain('IMG_0001')
    const [item] = store.libraryView()
    expect(item).toMatchObject({ scope: 'file', photo: { src: expect.stringMatching(/^https:\/\/s\.example\/[0-9a-f]{64}\.jpg$/) } })
    expect(state.pending).toEqual([])
  })
  it('拡張機能か署名アプリで入っているとき：サーバーが2つあっても、署名を頼むのは1枚につき3回', async () => {
    world.other = true
    state.servers = ['https://s.example', 'https://t.example']
    store.addPhotos([photo()], 'lib')
    await vi.waitFor(() => expect(store.waitingCount()).toBe(1))
    await store.confirmSend()
    expect(world.signs).toBe(3)
    expect(sent.map((e) => e.kind)).toEqual([1063])
    expect(store.libraryView()).toHaveLength(1)
    expect(state.pending).toEqual([])
  })
  it('お気に入りと、削除（記録とファイル）', async () => {
    store.addPhotos([photo()], 'lib')
    await settle()
    await store.confirmSend()
    const item = () => [...state.files.values()][0]!
    await store.setFavorite(item(), true)
    expect(store.favoriteItems()).toHaveLength(1)
    await store.setFavorite(item(), false)
    expect(store.favoriteItems()).toEqual([])
    await store.deleteItems([item()])
    expect(store.libraryView()).toEqual([])
    expect(sent.at(-1)).toMatchObject({ kind: 5 })
    expect(world.deletes).toHaveLength(2)
  })
})

describe('共有アルバム', () => {
  it('作って、ライブラリの写真を入れる。同じファイルを指して、送り直さない', async () => {
    store.addPhotos([photo()], 'lib')
    await settle()
    await store.confirmSend()
    const uploads = world.puts.length
    const album = await store.createAlbum('京都', ['b'.repeat(64)])
    expect(store.visibleAlbums().map(store.albumName)).toEqual(['京都'])
    store.addPhotos(store.libraryView(), album.id)
    await settle()
    await store.confirmSend()
    expect(world.puts).toHaveLength(uploads)
    expect(store.albumItems(album)).toHaveLength(1)
    expect(store.libraryView()).toHaveLength(1)
    // ライブラリから消しても、アルバムで使っているファイルは消さない
    await store.deleteItems([...state.files.values()])
    expect(world.deletes).toEqual([])
    expect(store.albumItems(album)).toHaveLength(1)
    await store.renameAlbum(album, '京都の旅')
    expect(store.albumName(album)).toBe('京都の旅')
    await store.removeFromAlbum(album, store.albumItems(album))
    expect(store.albumItems(album)).toEqual([])
    await store.leaveAlbum(album)
    expect(store.visibleAlbums()).toEqual([])
    expect(sent.every((e) => e.kind !== 30078 && e.kind !== 1059)).toBe(true)
  })
  it('招待状で作ったアルバムが出て、ここで足した写真が同じアルバムに入る', async () => {
    const coord = `31923:${ME}:party`
    relay.push(
      finalizeEvent({ kind: 31923, created_at: 1_700_000_000, content: '', tags: [['d', 'party'], ['title', '忘年会'], ['start', '1700100000'], ['L', 'xyz.atwig.invitation'], ['l', 'album', 'xyz.atwig.invitation']] }, sk),
    )
    await store.load()
    await settle()
    const [album] = store.visibleAlbums()
    expect(store.albumName(album!)).toBe('忘年会')
    store.addPhotos([photo()], album!.id)
    await settle()
    await store.confirmSend()
    expect(sent.at(-1)).toMatchObject({ kind: 1063, tags: expect.arrayContaining([['a', coord]]) })
    expect(store.albumItems(album!)).toHaveLength(1)
    expect(store.libraryView()).toEqual([])
  })
})

describe('一覧のサーバーが答えないとき', () => {
  it('規定のサーバーへ送り、記録の URL もそのサーバーになる（一覧は書き換えない）', async () => {
    state.servers = ['https://dead.example']
    const ok = globalThis.fetch
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://dead.example')) throw new TypeError('Failed to fetch')
      return ok(url, init)
    }) as typeof fetch
    try {
      store.addPhotos([photo()], 'lib')
      await settle()
      await store.confirmSend()
      expect(world.puts.map((p) => new URL(p.url).host)).toEqual(['blossom.band', 'blossom.band'])
      const rec = sent.find((e) => e.kind === 1063)!
      expect(rec.tags.find((t) => t[0] === 'url')?.[1]).toMatch(/^https:\/\/blossom\.band\//)
      expect(sent.some((e) => e.kind === 10063)).toBe(false)
      expect(state.pending).toEqual([])
    } finally {
      globalThis.fetch = ok
      ;(await import('../src/lib/blossom')).forgetDown()
    }
  })
})

describe('共有リンク', () => {
  const owner = generateSecretKey()
  const OWNER = getPublicKey(owner)
  const albumBy = (members: string[]) =>
    finalizeEvent(
      { kind: 30006, created_at: 1_700_000_000, content: '', tags: [['d', 'trip'], ['title', '旅行'], ['L', 'xyz.atwig.photo'], ['l', 'album', 'xyz.atwig.photo'], ...members.map((p) => ['p', p])] },
      owner,
    )
  const photoIn = (coord: string) =>
    finalizeEvent({ kind: 1063, created_at: 1_700_000_100, content: '', tags: [['url', `https://s.example/${'c'.repeat(64)}.jpg`], ['m', 'image/jpeg'], ['x', 'c'.repeat(64)], ['a', coord]] }, owner)
  const coord = () => `30006:${OWNER}:trip`

  it('リンクは手がかりのリレー付き。読むと、手がかりのない名前と座標になる。このアプリのアルバムだけ', async () => {
    const { naddrEncode } = await import('nostr-tools/nip19')
    const link = store.readLink(naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip', relays: ['wss://hint.example', 'https://bad.example'] }))
    expect(link).toEqual({ id: naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip' }), coord: coord(), relays: ['wss://hint.example'] })
    expect(store.readLink(naddrEncode({ kind: 31923, pubkey: OWNER, identifier: 'trip' }))).toBeNull()
    expect(store.readLink('naddr1broken')).toBeNull()
  })

  it('招かれていない人：見るだけで、コレクションには並ばず、参加もできない', async () => {
    relay.push(albumBy([]), photoIn(coord()))
    store.visit(store.readLink((await import('nostr-tools/nip19')).naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip' }))!)
    await settle()
    const a = [...state.albums.values()].find((x) => x.coord === coord())!
    expect(a).toMatchObject({ visitor: true })
    expect(store.albumItems(a)).toHaveLength(1)
    expect(store.visibleAlbums()).toEqual([])
    expect(store.isInvited(a)).toBe(false)
    await store.joinAlbum(a)
    expect(sent).toEqual([])
    expect(store.albumLink(a)).toMatch(/^http:\/\/localhost:3000\/#\/a\/naddr1/)
  })

  it('招かれた人：リンクから参加すると、メンバーになる', async () => {
    relay.push(albumBy([ME]))
    store.visit({ coord: coord(), relays: [] })
    await settle()
    const a = [...state.albums.values()].find((x) => x.coord === coord())!
    expect(store.isInvited(a)).toBe(true)
    expect(state.invites.size).toBe(1)
    await store.joinAlbum(a)
    expect(sent.map((e) => e.kind)).toEqual([30078])
    expect(a.visitor).toBe(false)
    expect(store.visibleAlbums().map(store.albumName)).toEqual(['旅行'])
    expect(state.invites.size).toBe(0)
  })

  it('見つからないときは、読み終えたことがわかる', async () => {
    store.visit({ coord: `30006:${OWNER}:none`, relays: [] })
    expect(store.visiting(`30006:${OWNER}:none`)).toBe(true)
    await settle()
    expect(store.visiting(`30006:${OWNER}:none`)).toBe(false)
  })
})
