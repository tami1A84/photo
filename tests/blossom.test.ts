import { afterEach, describe, expect, it, vi } from 'vitest'
import { authTemplate, authorization, fetchBlob, serversOf, serversOrDefault, upload, UploadError, DEFAULT_SERVERS } from '../src/lib/blossom'
import { sha256Hex } from '../src/lib/crypto'

afterEach(() => vi.unstubAllGlobals())

describe('写真のサーバー（Blossom）', () => {
  it('サーバー一覧は https だけ、並びのとおり', () => {
    const e = { tags: [['server', 'https://a.example/'], ['server', 'http://b.example'], ['server', 'https://c.example'], ['relay', 'x']] }
    expect(serversOf(e as never)).toEqual(['https://a.example', 'https://c.example'])
    expect(serversOrDefault([])).toEqual(['https://blossom.band', 'https://blossom.primal.net'])
    expect(serversOrDefault(['https://a.example'])).toEqual(['https://a.example'])
  })
  it('認証は t・x・expiration', () => {
    const t = authTemplate('upload', ['f'.repeat(64)], 100)
    expect(t.kind).toBe(24242)
    expect(t.tags).toContainEqual(['t', 'upload'])
    expect(t.tags).toContainEqual(['x', 'f'.repeat(64)])
    expect(t.tags.find((x) => x[0] === 'expiration')?.[1]).toBe(String(100 + 7200))
  })
  it('受け付けなかったら次のサーバー。返事の sha256 が合わなければ失敗', async () => {
    const x = 'e'.repeat(64)
    const calls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      if (url.startsWith('https://a.')) return new Response('', { status: 415 })
      if (url.startsWith('https://b.')) return new Response(JSON.stringify({ sha256: 'wrong' }))
      return new Response(JSON.stringify({ sha256: x }))
    })
    const file = { bytes: new Uint8Array([1]), x, type: 'image/jpeg', auth: 'Nostr x' }
    expect(await upload(['https://a.example', 'https://b.example', 'https://c.example'], [file])).toBe('https://c.example')
    expect(calls).toEqual(['https://a.example/upload', 'https://b.example/upload', 'https://c.example/upload'])
    await expect(upload(['https://a.example'], [file])).rejects.toMatchObject({ code: 'type' })
  })
  it('規定のサーバーは、先頭がつながらなくても、署名を断っても、予備へ送る', async () => {
    const x = 'e'.repeat(64)
    const file = { bytes: new Uint8Array([1]), x, type: 'image/jpeg', auth: 'Nostr x' }
    for (const refuse of [() => Promise.reject(new TypeError('Failed to fetch')), async () => new Response('', { status: 401 })]) {
      vi.stubGlobal('fetch', async (url: string) => (url.startsWith(DEFAULT_SERVERS[0]!) ? refuse() : new Response(JSON.stringify({ sha256: x }))))
      expect(await upload(serversOrDefault([]), [file])).toBe(DEFAULT_SERVERS[1])
    }
  })
  it('Authorization は、base64 でも base64url でも同じ文字', () => {
    for (const content of ['Upload blob', '写真を送る', 'a>b?c~d', 'x', 'xy']) {
      const token = authorization({ content } as never).slice('Nostr '.length)
      expect(token).toMatch(/^[A-Za-z0-9]+$/)
      expect(JSON.parse(atob(token))).toEqual({ content })
    }
  })
  it('取ってきたものは、名前の SHA-256 と合うものだけ', async () => {
    const good = new Uint8Array([1, 2, 3])
    const x = await sha256Hex(good)
    vi.stubGlobal('fetch', async (url: string) =>
      url.startsWith('https://bad.') ? new Response(new Uint8Array([9])) : new Response(good),
    )
    expect(await fetchBlob(['https://bad.example', 'https://good.example'], x)).toEqual(good)
    await expect(fetchBlob(['https://bad.example'], x)).rejects.toThrow()
    expect(UploadError).toBeTypeOf('function')
  })

  it('つながっているのに断られたときは、電波ではなくサーバーの名前で伝える', async () => {
    const { uploadErrorText } = await import('../src/lib/blossom')
    const blocked = async () => {
      throw new TypeError('Failed to fetch')
    }
    const orig = globalThis.fetch
    globalThis.fetch = blocked as typeof fetch
    try {
      const e = await upload(['https://a.example', 'https://b.example'], [{ bytes: new Uint8Array([1]), x: 'a'.repeat(64), type: 'image/jpeg', auth: 'Nostr x' }]).catch((e) => e)
      expect(e).toMatchObject({ code: 'network', server: 'a.example、b.example' })
      expect(uploadErrorText(e, true)).toBe('写真のサーバー（a.example、b.example）とやりとりできませんでした。')
      expect(uploadErrorText(e, false)).toBe('写真を送れませんでした。電波を確かめて、もう一度お試しください。')
    } finally {
      globalThis.fetch = orig
    }
  })

  it('送る順：ご自身の一覧のあとに規定のサーバー。答えなかったサーバーは、次の写真から後ろへ', async () => {
    const { uploadOrder, DEFAULT_SERVERS, forgetDown } = await import('../src/lib/blossom')
    forgetDown()
    expect(uploadOrder([])).toEqual(DEFAULT_SERVERS)
    expect(uploadOrder(['https://dead.example'])).toEqual(['https://dead.example', ...DEFAULT_SERVERS])
    expect(uploadOrder([DEFAULT_SERVERS[1]!])).toEqual([DEFAULT_SERVERS[1], DEFAULT_SERVERS[0]])
    const tried: string[] = []
    const orig = globalThis.fetch
    globalThis.fetch = (async (url: string) => {
      tried.push(new URL(url).host)
      if (url.startsWith('https://dead.example')) throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify({ sha256: 'a'.repeat(64) }))
    }) as typeof fetch
    try {
      const f = [{ bytes: new Uint8Array([1]), x: 'a'.repeat(64), type: 'image/jpeg', auth: 'Nostr x' }]
      const order = uploadOrder(['https://dead.example'])
      expect(await upload(order, f)).toBe(DEFAULT_SERVERS[0])
      expect(tried).toEqual(['dead.example', 'blossom.band'])
      tried.length = 0
      expect(await upload(order, f)).toBe(DEFAULT_SERVERS[0])
      expect(tried).toEqual(['blossom.band'])
    } finally {
      globalThis.fetch = orig
      forgetDown()
    }
  })
})
