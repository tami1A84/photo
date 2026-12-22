// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { state, type LibItem } from '../src/lib/store'
import { newAlbum } from '../src/lib/album'
import { photosScreen } from '../src/ui/photos'
import { collectionsScreen } from '../src/ui/collections'
import { newAlbumSheet } from '../src/ui/sheets'

const ME = 'b'.repeat(64)
const X = 'a'.repeat(64)
const ref = { x: X, size: 1, key: 'k', iv: 'i', type: 'image/jpeg', w: 4, h: 3 }

function item(id: string, taken: number, extra: Partial<LibItem['photo']> = {}): LibItem {
  return {
    scope: 'lib',
    id,
    coord: `30078:${ME}:photo.atwig.xyz:lib:${id}`,
    author: ME,
    photo: { full: ref, thumb: { ...ref, x: id.padEnd(64, '0') }, servers: ['https://s.example'], taken, added: taken, ...extra },
    at: taken,
  }
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  document.body.innerHTML = '<div id="app"></div>'
  state.me = ME
  state.lib.clear()
  state.albums.clear()
  state.invites.clear()
})

describe('画面の組み立て', () => {
  it('ライブラリ：見出し、項目の数、古い順の格子、タブ', () => {
    state.lib.set('1'.repeat(32), item('1'.repeat(32), 200))
    state.lib.set('2'.repeat(32), item('2'.repeat(32), 100, { fav: true }))
    state.lib.set('3'.repeat(32), item('3'.repeat(32), 300, { trashed: 5 }))
    const s = photosScreen('lib')
    document.body.append(s.el)
    expect(s.el.querySelector('h1')?.textContent).toBe('ライブラリ')
    expect(s.el.querySelector('.count')?.textContent).toBe('2 項目')
    const cells = [...s.el.querySelectorAll('.cell')] as HTMLElement[]
    expect(cells.map((c) => c.dataset.key)).toEqual([`lib/${'2'.repeat(32)}`, `lib/${'1'.repeat(32)}`])
    expect(cells[0]!.querySelector('.fav')).not.toBeNull()
    expect([...s.el.querySelectorAll('.tab')].map((t) => t.textContent)).toEqual(['ライブラリ', 'コレクション'])
  })

  it('コレクション：ピン留めと共有アルバム、新規のタイル', () => {
    const a = newAlbum()
    state.albums.set(a.pk, { pk: a.pk, keys: a, owner: ME, def: { name: '旅行', members: [], hidden: [] }, checked: true, items: new Map() })
    const s = collectionsScreen(() => {})
    const text = s.el.textContent ?? ''
    expect(text).toContain('ピン留め')
    expect(text).toContain('お気に入り')
    expect(text).toContain('最近削除した項目')
    expect(text).toContain('共有アルバム')
    expect(text).toContain('旅行')
    expect(s.el.querySelector('a.tile.album')?.getAttribute('href')).toBe(`#/a/${a.pk}`)
  })

  it('新規共有アルバム：名前を入れるまで作成を押せない', () => {
    newAlbumSheet()
    const dialog = document.querySelector('dialog')!
    expect(dialog.textContent).toContain('新規共有アルバム')
    expect(dialog.textContent).toContain('選択した人が参加できます')
    const ok = dialog.querySelector('[aria-label="作成"]') as HTMLButtonElement
    expect(ok.disabled).toBe(true)
    const name = dialog.querySelector('input') as HTMLInputElement
    name.value = '家族'
    name.dispatchEvent(new Event('input'))
    expect(ok.disabled).toBe(false)
  })

  it('人が書いた名前はテキストとして出す', () => {
    const a = newAlbum()
    state.albums.set(a.pk, { pk: a.pk, keys: a, owner: ME, def: { name: '<img src=x onerror=alert(1)>', members: [], hidden: [] }, checked: true, items: new Map() })
    const s = collectionsScreen(() => {})
    expect(s.el.querySelector('img[src="x"]')).toBeNull()
    expect(s.el.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('アバター', () => {
  it('自分と連絡先の人は写真、知らない人は頭文字', async () => {
    const { avatar } = await import('../src/ui/common')
    const friend = 'c'.repeat(64)
    const stranger = 'd'.repeat(64)
    state.profile = { name: 'N', picture: 'https://example.com/me.jpg' }
    state.contacts = [friend]
    state.names.set(friend, { name: 'さくら', picture: 'https://example.com/s.jpg' })
    state.names.set(stranger, { name: 'けんた', picture: 'https://example.com/k.jpg' })
    expect(avatar(ME).querySelector('img')?.getAttribute('src')).toBe('https://example.com/me.jpg')
    expect(avatar(friend).querySelector('img')?.getAttribute('src')).toBe('https://example.com/s.jpg')
    const s = avatar(stranger)
    expect(s.querySelector('img')).toBeNull()
    expect(s.textContent).toBe('け')
  })
})
