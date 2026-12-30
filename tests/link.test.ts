// @vitest-environment happy-dom
// 共有リンクで開く：手がかりのない場所に置き換え、届くまでは見出しだけ。届いたら、見るだけのアルバム。
import { describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { matchFilter, type Event, type Filter } from 'nostr-tools'
import { naddrEncode } from 'nostr-tools/nip19'

const ME = 'b'.repeat(64)
const owner = generateSecretKey()
const OWNER = getPublicKey(owner)
const world = vi.hoisted(() => ({ relay: [] as unknown[], asked: [] as string[][], hold: null as null | Promise<void> }))

vi.mock('../src/lib/keys', () => ({
  currentPubkey: () => ME,
  signOut: () => {},
  sign: async () => {
    throw new Error('no')
  },
  keys: {},
}))
vi.mock('../src/lib/relays', async (orig) => {
  const read = async (relays: string[], f: Filter) => {
    world.asked.push(relays)
    await world.hold
    return (world.relay as Event[]).filter((e) => matchFilter(f, e))
  }
  return { ...(await orig<typeof import('../src/lib/relays')>()), query: read, queryAll: read, readOne: async (url: string, f: Filter) => ({ events: await read([url], f), count: 0, done: true }) }
})
vi.mock('../src/lib/store', async (orig) => {
  const real = await orig<typeof import('../src/lib/store')>()
  return { ...real, start: async () => {}, load: async () => {}, refreshIfStale: () => {} }
})

const settle = () => new Promise((r) => setTimeout(r, 20))

describe('共有リンクで開く', () => {
  it('届くまでは見出しだけ。届いたら写真が並び、メンバーではないので「メンバー」と「参加」は出ない', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    document.body.innerHTML = '<div id="app"></div>'
    let release!: () => void
    world.hold = new Promise((r) => (release = r))
    world.relay.push(
      finalizeEvent({ kind: 30006, created_at: 1_700_000_000, content: '', tags: [['d', 'trip'], ['title', '旅行'], ['L', 'xyz.atwig.photo'], ['l', 'album', 'xyz.atwig.photo']] }, owner),
      finalizeEvent(
        { kind: 1063, created_at: 1_700_000_100, content: '', tags: [['url', `https://s.example/${'c'.repeat(64)}.jpg`], ['m', 'image/jpeg'], ['x', 'c'.repeat(64)], ['a', `30006:${OWNER}:trip`]] },
        owner,
      ),
    )
    const id = naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip' })
    history.replaceState(null, '', `#/a/${naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip', relays: ['wss://hint.example'] })}`)

    const { state } = await import('../src/lib/store')
    state.me = ME
    await import('../src/main')
    await settle()
    const app = document.getElementById('app')!
    expect(location.hash).toBe(`#/a/${id}`)
    expect(app.querySelector('h1')?.textContent).toBe('共有アルバム')
    expect(app.querySelector('.cell')).toBeNull()

    release()
    world.hold = null
    await settle()
    expect(world.asked.some((r) => r.includes('wss://hint.example'))).toBe(true)
    expect(app.querySelector('h1')?.textContent).toBe('旅行')
    expect(app.querySelectorAll('.cell')).toHaveLength(1)
    const labels = [...app.querySelectorAll('.large-header button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(labels).toEqual(['リンクを共有', '選択'])
    expect([...app.querySelectorAll('button')].some((b) => b.textContent === '参加')).toBe(false)
    ;(app.querySelector('.tab-add') as HTMLButtonElement).click()
    expect(document.querySelector('dialog[open]')?.textContent).toContain('メンバーではないので、写真を足せません。')
    ;(document.querySelector('dialog[open] button') as HTMLButtonElement).click()
    expect(state.albums.get(id)?.visitor).toBe(true)

    // 見つからないリンク：1文で伝えて、コレクションへ
    history.pushState(null, '', `#/a/${naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'none' })}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await settle()
    await settle()
    expect(location.hash).toBe('#/c')
    expect(document.querySelector('dialog[open]')?.textContent).toContain('共有アルバムを開けませんでした。')
  })
})
