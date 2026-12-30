// @vitest-environment happy-dom
// サインインしていない人が共有リンクを開く：写真を見て開ける。端末には何も覚えない。「サインイン」で初回の画面、戻ればアルバム。
import { describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { matchFilter, type Event, type Filter } from 'nostr-tools'
import { naddrEncode } from 'nostr-tools/nip19'

const owner = generateSecretKey()
const OWNER = getPublicKey(owner)
const world = vi.hoisted(() => ({ relay: [] as unknown[], puts: [] as string[] }))

vi.mock('../src/lib/keys', () => ({
  currentPubkey: () => null,
  signOut: () => {},
  sign: async () => {
    throw new Error('no')
  },
  keys: {},
}))
vi.mock('../src/lib/relays', async (orig) => {
  const read = async (_: string[], f: Filter) => (world.relay as Event[]).filter((e) => matchFilter(f, e))
  return { ...(await orig<typeof import('../src/lib/relays')>()), query: read, queryAll: read, readOne: async (url: string, f: Filter) => ({ events: await read([url], f), count: 0, done: true }), publish: async () => [] }
})
vi.mock('../src/lib/db', async (orig) => {
  const real = await orig<typeof import('../src/lib/db')>()
  return { ...real, db: { ...real.db, put: async (store: string) => void world.puts.push(store) } }
})
vi.mock('../src/ui/signin', async () => {
  const { h, replaceChildren } = await import('../src/lib/dom')
  return {
    signinScreen: () => {
      document.body.dataset.screen = 'signin'
      replaceChildren(document.getElementById('app')!, h('main', { class: 'signin' }, 'パスキーで始める'))
    },
  }
})

const settle = () => new Promise((r) => setTimeout(r, 30))

describe('サインインしていない人が共有リンクを開く', () => {
  it('写真が並び、開ける。端末に覚えない。「サインイン」で初回の画面、戻ればアルバム', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    document.body.innerHTML = '<div id="app"></div>'
    const url = `https://s.example/${'c'.repeat(64)}.jpg`
    world.relay.push(
      finalizeEvent({ kind: 30006, created_at: 1_700_000_000, content: '', tags: [['d', 'trip'], ['title', '旅行'], ['L', 'xyz.atwig.photo'], ['l', 'album', 'xyz.atwig.photo']] }, owner),
      finalizeEvent({ kind: 1063, created_at: 1_700_000_100, content: '', tags: [['url', url], ['m', 'image/jpeg'], ['x', 'c'.repeat(64)], ['a', `30006:${OWNER}:trip`]] }, owner),
    )
    const id = naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip' })
    history.replaceState(null, '', `#/a/${naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'trip', relays: ['wss://hint.example'] })}`)

    await import('../src/main')
    await settle()
    const app = document.getElementById('app')!
    expect(location.hash).toBe(`#/a/${id}`)
    expect(app.querySelector('h1')?.textContent).toBe('旅行')
    expect(app.querySelectorAll('.cell')).toHaveLength(1)
    // 戻る・選択・メンバー・下のタブは出さない。リンクを渡すのと「サインイン」だけ
    expect(app.querySelector('.large-header .back')).toBeNull()
    expect([...app.querySelectorAll('.large-header button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['リンクを共有'])
    expect(app.querySelector('.tabbar')).toBeNull()
    expect(world.puts).toEqual([])

    // 写真を開く
    ;(app.querySelector('.cell') as HTMLElement).click()
    await settle()
    expect(location.hash).toMatch(new RegExp(`^#/v/${id}/`))
    expect(app.querySelector('.viewer')).not.toBeNull()
    history.back()
    await settle()
    expect(location.hash).toBe(`#/a/${id}`)

    // 「サインイン」で初回の画面。戻ると、アルバム
    const signin = [...app.querySelectorAll('button')].find((b) => b.textContent === 'サインイン')!
    signin.click()
    await settle()
    expect(app.querySelector('main.signin')).not.toBeNull()
    expect(location.hash).toBe(`#/a/${id}`)
    history.back()
    await settle()
    expect(app.querySelector('main.signin')).toBeNull()
    expect(app.querySelector('h1')?.textContent).toBe('旅行')

    // 見つからないリンク：1文で伝えて、初回の画面
    history.pushState(null, '', `#/a/${naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 'none' })}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await settle()
    await settle()
    expect(document.querySelector('dialog[open]')?.textContent).toContain('共有アルバムを開けませんでした。')
    expect(app.querySelector('main.signin')).not.toBeNull()
    expect(world.puts).toEqual([])
  })
})
