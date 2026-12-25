// @vitest-environment happy-dom
// 写真を見る画面から格子へ戻るとき：格子を作り直さない。戻る・進む（Safari のスワイプ）では動きを重ねない。
import { describe, expect, it, vi } from 'vitest'

const ME = 'b'.repeat(64)
const X = 'a'.repeat(64)
const ID = '1'.repeat(32)

vi.mock('../src/lib/keys', () => ({
  currentPubkey: () => ME,
  signOut: () => {},
  sign: async () => {
    throw new Error('no')
  },
  keys: {},
}))

vi.mock('../src/lib/store', async (orig) => {
  const real = await orig<typeof import('../src/lib/store')>()
  return { ...real, start: async () => {}, load: async () => {}, refreshIfStale: () => {} }
})

describe('写真を見たあと、格子へ戻る', () => {
  it('格子は同じものを見せ、スワイプで戻るときは動きを付けない', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    const vt = vi.fn((cb: () => void) => cb())
    ;(document as unknown as { startViewTransition: unknown }).startViewTransition = vt
    document.body.innerHTML = '<div id="app"></div>'
    history.replaceState(null, '', '#/')

    const { state } = await import('../src/lib/store')
    state.me = ME
    const ref = { x: X, size: 1, key: 'k', iv: 'i', type: 'image/jpeg', w: 4, h: 3 }
    state.lib.set(ID, {
      scope: 'lib',
      id: ID,
      coord: `30078:${ME}:photo.atwig.xyz:lib:${ID}`,
      author: ME,
      photo: { full: ref, thumb: ref, servers: ['https://s.example'], taken: 1, added: 1 },
      at: 1,
    })
    await import('../src/main')
    await new Promise((r) => setTimeout(r, 0))
    const app = document.getElementById('app')!
    const grid = app.querySelector('main.photos')!
    expect(grid).not.toBeNull()
    const header = grid.querySelector('.large-header')!
    const tabs = grid.querySelector('.tabbar')!

    // 写真を開く（新しい項目）：動きを付ける。格子は下に残る
    // 新しい項目（ブラウザでは、ハッシュへ進むと state は空）
    history.pushState(null, '', `#/v/lib/${ID}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(vt).toHaveBeenCalledTimes(1)
    expect(app.querySelector('.viewer')).not.toBeNull()
    expect(grid.isConnected).toBe(true)
    expect(grid.getAttribute('aria-hidden')).toBe('true')

    // スワイプで戻る：起動したときに印を付けた項目へ戻る。動きを付けず、同じ格子を見せる
    const gridEntry = { photo: 1 }
    history.replaceState(gridEntry, '', '#/')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(vt).toHaveBeenCalledTimes(1)
    expect(app.querySelector('.viewer')).toBeNull()
    expect(app.querySelector('main.photos')).toBe(grid)
    expect(grid.hasAttribute('aria-hidden')).toBe(false)
    // 見出しとタブも作り直さない（ぼかしの層を作り直すと、Safari でちらつく）
    expect(grid.querySelector('.large-header')).toBe(header)
    expect(grid.querySelector('.tabbar')).toBe(tabs)
  })
})
