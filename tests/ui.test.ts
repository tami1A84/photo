// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { state, type Album, type LibItem } from '../src/lib/store'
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

function album(name: string, extra: Partial<Album> = {}): Album {
  return { id: 'naddr1test', coord: `30006:${ME}:t`, owner: ME, def: { name, members: [], hidden: [] }, guests: [], checked: true, items: new Map(), ...extra }
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  document.body.innerHTML = '<div id="app"></div>'
  state.me = ME
  state.lib.clear()
  state.files.clear()
  state.posted.clear()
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

  it('ライブラリ：Nostr に投稿した写真も日時の順に並び、選ぶと削除は押せない', async () => {
    state.lib.set('1'.repeat(32), item('1'.repeat(32), 200))
    const pid = 'c'.repeat(32)
    const pref = { x: '', key: '', iv: '', type: 'image/jpeg', w: 1, h: 1, size: 0 }
    state.posted.set(pid, {
      scope: 'posted',
      id: pid,
      coord: 'd'.repeat(64),
      author: ME,
      photo: { full: pref, thumb: pref, servers: [], taken: 100, added: 100, src: 'https://x.example/a.jpg' },
      at: 100,
    })
    const s = photosScreen('lib')
    document.body.append(s.el)
    expect(s.el.querySelector('.count')?.textContent).toBe('2 項目')
    const cells = [...s.el.querySelectorAll('.cell')] as HTMLElement[]
    expect(cells.map((c) => c.dataset.key)).toEqual([`posted/${pid}`, `lib/${'1'.repeat(32)}`])
    const { thumbUrl } = await import('../src/lib/store')
    await expect(thumbUrl(state.posted.get(pid)!.photo)).resolves.toBe('https://x.example/a.jpg')
    const select = [...s.el.querySelectorAll('button')].find((b) => b.textContent === '選択')!
    select.click()
    ;(s.el.querySelector(`[data-key="posted/${pid}"]`) as HTMLElement).click()
    const action = (label: string) => s.el.querySelector(`.tabbar.selection [aria-label="${label}"]`) as HTMLButtonElement
    expect(action('共有').disabled).toBe(false)
    expect(action('共有アルバムに追加').disabled).toBe(false)
    expect(action('削除').disabled).toBe(true)
  })

  it('コレクション：ピン留めと共有アルバム、新規のタイル', () => {
    const a = album('旅行')
    state.albums.set(a.id, a)
    const s = collectionsScreen(() => {})
    const text = s.el.textContent ?? ''
    expect(text).toContain('ピン留め')
    expect(text).toContain('お気に入り')
    expect(text).toContain('最近削除した項目')
    expect(text).toContain('共有アルバム')
    expect(text).toContain('旅行')
    expect(s.el.querySelector('a.tile.album')?.getAttribute('href')).toBe(`#/a/${a.id}`)
  })

  it('新規共有アルバム：名前を入れるまで作成を押せない', () => {
    newAlbumSheet()
    const dialog = document.querySelector('dialog')!
    expect(dialog.textContent).toContain('新規共有アルバム')
    expect(dialog.textContent).toContain('選択した人が参加できます')
    expect(dialog.textContent).toContain('アルバムと写真は公開されます。')
    const ok = dialog.querySelector('[aria-label="作成"]') as HTMLButtonElement
    expect(ok.disabled).toBe(true)
    const name = dialog.querySelector('input') as HTMLInputElement
    name.value = '家族'
    name.dispatchEvent(new Event('input'))
    expect(ok.disabled).toBe(false)
  })

  it('新規共有アルバム：開いたら名前の欄にいて、写真はあとから届いたものも選べ、選び直しで前の選択が残る', async () => {
    // 見えそうになったらすぐ読む IntersectionObserver
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private cb: (e: { isIntersecting: boolean; target: Element }[]) => void) {}
        observe(target: Element) {
          this.cb([{ isIntersecting: true, target }])
        }
        unobserve() {}
        disconnect() {}
      },
    )
    const { cancelWaiting } = await import('../src/lib/store')
    newAlbumSheet()
    const sheet = document.querySelector('dialog')!
    const name = sheet.querySelector('input') as HTMLInputElement
    expect(document.activeElement).toBe(name)
    const pick = [...sheet.querySelectorAll('button')].find((b) => b.textContent === '写真を追加') as HTMLButtonElement
    // ライブラリがまだ空でも押せる
    expect(pick.disabled).toBe(false)
    pick.click()
    const picker = [...document.querySelectorAll('dialog')].at(-1)!
    expect(picker.textContent).toContain('ライブラリに写真がありません。')
    // 開いているあいだにリレーから写真が届く
    const pref = { x: 'f'.repeat(64), key: '', iv: '', type: 'image/jpeg', w: 1, h: 1, size: 0 }
    const pid = 'c'.repeat(32)
    state.files.set(pid, { scope: 'file', id: pid, coord: 'c'.repeat(64), author: ME, photo: { full: pref, thumb: pref, servers: [], taken: 9, added: 9, src: 'https://x.example/a.jpg' }, at: 9 })
    cancelWaiting() // 変わったことを知らせる
    await new Promise((r) => setTimeout(r, 0))
    const cell = picker.querySelector(`[data-key="file/${pid}"]`) as HTMLButtonElement
    expect(cell).not.toBeNull()
    expect(cell.querySelector('img')!.getAttribute('src')).toBe('https://x.example/a.jpg')
    cell.click()
    ;(picker.querySelector('[aria-label="完了"]') as HTMLButtonElement).click()
    expect(pick.textContent).toBe('1枚の写真')
    // もう一度開くと、選んだまま
    pick.click()
    const again = [...document.querySelectorAll('dialog')].at(-1)!
    expect(again.querySelector(`[data-key="file/${pid}"]`)?.getAttribute('aria-pressed')).toBe('true')
  })

  it('アルバムの＋：ライブラリがまだ届いていなくても「ライブラリから選ぶ」を押せる', async () => {
    const { openAddPhotos } = await import('../src/ui/sheets')
    openAddPhotos(album('旅行'))
    const lib = [...document.querySelectorAll('dialog button')].find((b) => b.textContent === 'ライブラリから選ぶ') as HTMLButtonElement
    expect(lib.disabled).toBe(false)
    lib.click()
    expect([...document.querySelectorAll('dialog')].at(-1)!.textContent).toContain('ライブラリに写真がありません。')
  })

  it('アルバムを作るときに選んだ写真は、確認のシートを出さない（「追加」で足す写真は出す）', async () => {
    const { addPhotos, waitingCount } = await import('../src/lib/store')
    state.pending = []
    const pref = { x: 'f'.repeat(64), key: '', iv: '', type: 'image/jpeg', w: 1, h: 1, size: 0 }
    const it2 = { scope: 'file' as const, id: 'd'.repeat(32), coord: 'd'.repeat(64), author: ME, photo: { full: pref, thumb: pref, servers: [], taken: 1, added: 1, src: 'https://x.example/b.jpg' }, at: 1 }
    addPhotos([it2], 'naddr1test', true)
    await new Promise((r) => setTimeout(r, 0))
    expect(state.pending[0]?.confirmed).toBe(true)
    expect(waitingCount()).toBe(0)
    state.pending = []
    addPhotos([it2], 'naddr1test')
    await new Promise((r) => setTimeout(r, 0))
    expect(waitingCount()).toBe(1)
    state.pending = []
  })

  it('前の暗号化したアルバム：写真は足せない。退出はできて、人は変えられない', async () => {
    const a = album('むかし', { id: 'e'.repeat(64), coord: undefined })
    state.albums.set(a.id, a)
    const s = photosScreen(a.id)
    ;(s.el.querySelector('.tab-add') as HTMLButtonElement).click()
    expect(document.querySelector('dialog')?.textContent).toContain('暗号化した前の共有アルバムには、写真を足せません。')
    document.querySelector('dialog')!.remove()
    const { openMembers } = await import('../src/ui/sheets')
    openMembers(a)
    const text = document.querySelector('dialog')!.textContent
    expect(text).toContain('共有アルバムを削除')
    expect(text).not.toContain('人を追加')
  })

  it('招待状のアルバム：メンバーは見るだけ', async () => {
    const { openMembers } = await import('../src/ui/sheets')
    openMembers(album('忘年会', { coord: `31923:${ME}:party` }))
    expect(document.querySelector('dialog')!.querySelectorAll('.sheet-body button')).toHaveLength(0)
  })

  it('共有リンク：このアプリのアルバムの見出しに出て、共有シートにアルバムのリンクを渡す', async () => {
    const OWNER = 'c'.repeat(64)
    const { naddrEncode, decode } = await import('nostr-tools/nip19')
    const a = album('旅行', { id: naddrEncode({ kind: 30006, pubkey: OWNER, identifier: 't' }), coord: `30006:${OWNER}:t`, owner: OWNER })
    state.albums.set(a.id, a)
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share }))
    const s = photosScreen(a.id)
    const labels = () => [...s.el.querySelectorAll('.large-header button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(labels()).toEqual(['リンクを共有', 'メンバー'])
    ;(s.el.querySelector('[aria-label="リンクを共有"]') as HTMLButtonElement).click()
    await new Promise((r) => setTimeout(r, 0))
    const { title, url } = (share.mock.calls[0] as unknown as [{ title: string; url: string }])[0]
    expect(title).toBe('旅行')
    const d = decode(url.split('#/a/')[1]!)
    expect(d).toMatchObject({ type: 'naddr', data: { kind: 30006, pubkey: OWNER, identifier: 't' } })
    vi.unstubAllGlobals()

    // 前の暗号化したアルバムと、招待状のアルバムには出さない
    for (const b of [album('むかし', { id: 'e'.repeat(64), coord: undefined }), album('忘年会', { id: 'naddr1party', coord: `31923:${ME}:party` })]) {
      state.albums.set(b.id, b)
      expect(photosScreen(b.id).el.querySelector('[aria-label="リンクを共有"]')).toBeNull()
    }
  })

  it('共有リンクで開いた、招かれた人：「参加」が出る。メンバーのシートは出さない', () => {
    const a = album('旅行', { owner: 'c'.repeat(64), coord: `30006:${'c'.repeat(64)}:t`, def: { name: '旅行', members: [ME], hidden: [] }, visitor: true })
    state.albums.set(a.id, a)
    const s = photosScreen(a.id)
    expect(s.el.querySelector('[aria-label="メンバー"]')).toBeNull()
    expect([...s.el.querySelectorAll('button')].filter((b) => b.textContent === '参加')).toHaveLength(1)
  })

  it('戻るのある見出しは2段（上にボタン、下に名前）。ライブラリとコレクションは1段のまま', () => {
    const a = album('小倉オフ')
    state.albums.set(a.id, a)
    expect(photosScreen(a.id).el.querySelector('.large-header')!.classList.contains('stacked')).toBe(true)
    expect(photosScreen('trash').el.querySelector('.large-header')!.classList.contains('stacked')).toBe(true)
    expect(photosScreen('lib').el.querySelector('.large-header')!.classList.contains('stacked')).toBe(false)
    expect(collectionsScreen(() => {}).el.querySelector('.large-header')!.classList.contains('stacked')).toBe(false)
  })

  it('送る前の確認に、公開されることを出す', async () => {
    const { maybeConfirmSend } = await import('../src/ui/sheets')
    state.pending = [{ tmp: 't', target: 'lib', source: new File([], 'a'), status: 'waiting' }]
    maybeConfirmSend()
    expect(document.querySelector('dialog')?.textContent).toContain('写真は公開されます。')
    state.pending = []
  })

  it('人が書いた名前はテキストとして出す', () => {
    const a = album('<img src=x onerror=alert(1)>')
    state.albums.set(a.id, a)
    const s = collectionsScreen(() => {})
    expect(s.el.querySelector('img[src="x"]')).toBeNull()
    expect(s.el.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('メモリー', () => {
  const at = (m: number) => Math.floor(new Date(2026, m, 1, 12).getTime() / 1000)
  const posted = (id: string, m: number) => {
    const pref = { x: '', key: '', iv: '', type: 'image/jpeg', w: 1, h: 1, size: 0 }
    state.posted.set(id, {
      scope: 'posted', id, coord: id, author: ME, at: at(m),
      photo: { full: pref, thumb: pref, servers: [], taken: at(m), added: at(m), src: `https://x.example/${id[0]}.jpg` },
    })
  }

  it('コレクションに年の表紙が出る。写真がないときは出さない', () => {
    expect(collectionsScreen(() => {}).el.textContent).not.toContain('メモリー')
    for (const [i, m] of [[1, 0], [2, 3], [3, 8]] as const) posted(String(i).repeat(32), m)
    const s = collectionsScreen(() => {})
    expect(s.el.textContent).toContain('メモリー')
    expect(s.el.querySelector('a.memory-card')?.getAttribute('href')).toBe('#/m/2026')
  })

  it('流して、次の写真へ進み、最後で止まる。開けない写真は飛ばす', async () => {
    vi.useFakeTimers()
    const srcs: string[] = []
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      set(this: HTMLImageElement, v: string) {
        this.setAttribute('src', v)
        srcs.push(v)
        queueMicrotask(() => this.dispatchEvent(new Event(v.endsWith('/2.jpg') ? 'error' : 'load')))
      },
      get(this: HTMLImageElement) { return this.getAttribute('src') ?? '' },
    })
    try {
      for (const [i, m] of [[1, 0], [2, 3], [3, 8]] as const) posted(String(i).repeat(32), m)
      const { memoriesOf } = await import('../src/lib/memories')
      const { libraryView } = await import('../src/lib/store')
      const { memoryScreen, SLIDE_MS } = await import('../src/ui/memory')
      const s = memoryScreen(memoriesOf(libraryView())[0]!, '#/c', { share: () => {} })
      document.body.append(s.el)
      const shown = () => [...s.el.querySelectorAll('.m-frame img')].at(-1)?.getAttribute('src')
      const play = () => s.el.querySelectorAll('.v-action')[1]!.getAttribute('aria-label')
      const sound = s.el.querySelector('[aria-label="音楽"]') as HTMLButtonElement
      expect(sound.getAttribute('aria-pressed')).toBe('true')
      sound.click()
      expect(sound.getAttribute('aria-pressed')).toBe('false')
      expect(localStorage.getItem('photo:memory-sound')).toBe('off')
      sound.click()
      expect(s.el.querySelector('[aria-label="動画を保存"]')).not.toBeNull()
      await vi.advanceTimersByTimeAsync(10)
      expect(shown()).toBe('https://x.example/1.jpg')
      expect(play()).toBe('一時停止')
      await vi.advanceTimersByTimeAsync(SLIDE_MS)
      expect(shown()).toBe('https://x.example/3.jpg')
      await vi.advanceTimersByTimeAsync(SLIDE_MS)
      expect(play()).toBe('もう一度')
      ;(s.el.querySelectorAll('.v-action')[1] as HTMLButtonElement).click()
      await vi.advanceTimersByTimeAsync(10)
      expect(shown()).toBe('https://x.example/1.jpg')
      ;(s.el.querySelector('.m-stage') as HTMLElement).click()
      expect(play()).toBe('再生')
      await vi.advanceTimersByTimeAsync(SLIDE_MS * 3)
      expect(shown()).toBe('https://x.example/1.jpg')
      s.destroy()
    } finally {
      Object.defineProperty(HTMLImageElement.prototype, 'src', desc)
      vi.useRealTimers()
    }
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
