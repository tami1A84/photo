// @vitest-environment happy-dom
// 写真を見る画面：大きい写真が読めなくても、並べる写真を消さない。どちらも読めなければ、ないことを出す。
import { describe, expect, it, vi } from 'vitest'
import { viewerScreen } from '../src/ui/viewer'
import type { Item } from '../src/lib/store'

const ref = { x: '', key: '', iv: '', type: 'image/jpeg', w: 4, h: 3, size: 0 }
const shared = (id: string, src: string, thumbSrc: string): Item => ({
  scope: 'naddr1x',
  id,
  coord: id.padEnd(64, '0'),
  author: 'c'.repeat(64),
  photo: { full: ref, thumb: ref, servers: [], taken: 1, added: 1, src, thumbSrc },
  at: 1,
})

describe('写真を見る画面で、読めない写真', () => {
  it('大きい写真が止まったサーバーにあれば、並べる写真のまま。どちらも読めなければ「ない」', async () => {
    // 読める URL だけ load、ほかは error
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        referrerPolicy = ''
        decoding = ''
        set src(u: string) {
          setTimeout(() => (u.startsWith('https://ok.example/') ? this.onload?.() : this.onerror?.()), 0)
        }
      },
    )
    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
    document.body.innerHTML = ''
    const a = shared('1'.repeat(32), 'https://dead.example/full.jpg', 'https://ok.example/thumb.jpg')
    const v = viewerScreen('naddr1x', [a], a.id, '#/a/naddr1x', { share: () => {} })
    document.body.append(v.el)
    await new Promise((r) => setTimeout(r, 20))
    const slide = v.el.querySelector('.v-slide')!
    expect(slide.querySelector('img')!.getAttribute('src')).toBe('https://ok.example/thumb.jpg')
    expect(slide.classList.contains('missing')).toBe(false)
    // 回線が戻ったら、大きい写真をもう一度取りに行く（ここでは読めるようになった）
    a.photo.src = 'https://ok.example/full.jpg'
    window.dispatchEvent(new Event('online'))
    await new Promise((r) => setTimeout(r, 20))
    expect(slide.querySelector('img')!.getAttribute('src')).toBe('https://ok.example/full.jpg')

    const b = shared('2'.repeat(32), 'https://dead.example/full.jpg', 'https://dead.example/thumb.jpg')
    const w = viewerScreen('naddr1x', [b], b.id, '#/a/naddr1x', { share: () => {} })
    document.body.append(w.el)
    await new Promise((r) => setTimeout(r, 20))
    expect(w.el.querySelector('.v-slide')!.classList.contains('missing')).toBe(true)
    v.destroy?.()
    w.destroy?.()
    vi.unstubAllGlobals()
  })
})
