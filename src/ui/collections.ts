// コレクション（pattern.collections）。参加の知らせ、メモリー（一年の振り返り）、ピン留め（お気に入り・最近削除した項目）、共有アルバム。
// 区切りの見出しの右の丸いボタンで、たたむ・ひらく（端末に覚える）。

import { button, h, replaceChildren } from '../lib/dom'
import { icon } from '../lib/icons'
import { memoriesOf, type Memory } from '../lib/memories'
import { unlockAudio } from '../lib/soundtrack'
import { albumItems, albumName, favoriteItems, fullUrl, libraryView, state, thumbUrl, trashedItems, visibleAlbums, type LibItem } from '../lib/store'
import { glassButton, largeHeader, tabbar } from './bars'
import { avatar } from './common'
import { accountSheet, cover, inviteRow, newAlbumSheet, pickFiles } from './sheets'

const FOLD_KEY = 'photo:folded'
function folded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]'))
  } catch {
    return new Set()
  }
}
function setFolded(s: Set<string>) {
  try {
    localStorage.setItem(FOLD_KEY, JSON.stringify([...s]))
  } catch {
    /* 覚えられなくても、たたむだけ */
  }
}

function section(key: string, title: string, href: string | null, content: HTMLElement, extra: HTMLElement | null = null) {
  const fold = folded()
  const sec = h('section', { class: `collection${fold.has(key) ? ' folded' : ''}`, 'aria-label': title })
  const toggle = button({ class: 'fold', 'aria-label': fold.has(key) ? `${title}をひらく` : `${title}をたたむ`, 'aria-expanded': String(!fold.has(key)) }, icon('down'))
  toggle.addEventListener('click', () => {
    const f = folded()
    if (f.has(key)) f.delete(key)
    else f.add(key)
    setFolded(f)
    sec.classList.toggle('folded', f.has(key))
    toggle.setAttribute('aria-expanded', String(!f.has(key)))
    toggle.setAttribute('aria-label', f.has(key) ? `${title}をひらく` : `${title}をたたむ`)
  })
  const heading = href ? h('a', { class: 'section-title', href }, h('h2', {}, title), icon('chevron')) : h('h2', { class: 'section-title' }, title)
  sec.append(h('div', { class: 'section-head' }, heading, h('div', { class: 'section-right' }, extra, toggle)), content)
  return sec
}

/** 写真を表紙にしたタイル。名前は写真の上の左下。 */
function photoTile(href: string, label: string, item: LibItem | undefined, iconName: string) {
  const el = h(
    'a',
    { class: `tile${item ? '' : ' empty'}`, href },
    item ? h('img', { alt: '', decoding: 'async' }) : icon(iconName),
    h('span', { class: 'tile-label' }, label),
  )
  if (item) void thumbUrl(item.photo).then((u) => ((el.querySelector('img') as HTMLImageElement).src = u), () => {})
  return el
}

/** メモリーの表紙。先に小さい写真を出して、届いたら見る写真に差し替える。 */
function memoryCard(m: Memory) {
  const img = h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' })
  let sharp = false
  void thumbUrl(m.cover.photo).then((u) => !sharp && (img.src = u), () => {})
  void fullUrl(m.cover.photo).then((u) => ((sharp = true), (img.src = u)), () => {})
  return h(
    'a',
    // 音楽は、押した処理の中でしか鳴らせない（Safari）
    { class: 'tile memory-card', href: `#/m/${m.year}`, onclick: () => unlockAudio() },
    img,
    h('span', { class: 'tile-label' }, `${m.year}年`, h('span', { class: 'tile-sub' }, '一年の振り返り')),
  )
}

export function collectionsScreen(onSignOut: () => void) {
  const root = h('main', { class: 'collections' })
  // 見せるものが変わらなければ作り直さない（ぼかしの層や写真を作り直すと、戻ったときにちらつく）
  let sig = ''

  function update() {
    const me = state.me!
    const favs = favoriteItems()
    const trashed = trashedItems()
    const albums = visibleAlbums()
    const memories = memoriesOf(libraryView())
    const invites = [...state.invites.values()].sort((a, b) => b.at - a.at)
    const next = JSON.stringify([
      me,
      state.profile?.picture ?? null,
      state.profile?.name ?? null,
      state.profile?.display_name ?? null,
      favs.at(-1)?.id ?? null,
      trashed.at(-1)?.id ?? null,
      albums.map((a) => [a.pk, albumName(a), albumItems(a).at(-1)?.id ?? null]),
      memories.map((m) => [m.year, m.items.length, m.cover.id]),
      invites.map((i) => [i.album, i.at, i.name, state.names.get(i.owner)?.name ?? null, state.names.get(i.owner)?.picture ?? null]),
    ])
    if (next === sig) return
    sig = next

    const shelf = (...tiles: HTMLElement[]) => h('div', { class: 'shelf' }, ...tiles)
    const albumTiles = albums.map((a) =>
      h('a', { class: 'tile album', href: `#/a/${a.pk}` }, cover(a), h('span', { class: 'tile-label' }, albumName(a))),
    )
    const newTile = button(
      { class: 'tile new', 'aria-label': '新規共有アルバム', onclick: () => newAlbumSheet() },
      icon('plus'),
      h('span', { class: 'tile-label' }, '新規共有アルバム'),
    )

    replaceChildren(
      root,
      largeHeader({
        title: 'コレクション',
        right: [button({ class: 'glass-button round me', 'aria-label': '自分', onclick: () => accountSheet(onSignOut) }, avatar(me))],
      }),
      invites.length ? section('invites', '参加の知らせ', null, h('div', { class: 'group invites' }, ...invites.map(inviteRow))) : null,
      memories.length ? section('memories', 'メモリー', null, shelf(...memories.map(memoryCard))) : null,
      section(
        'pinned',
        'ピン留め',
        null,
        shelf(
          photoTile('#/fav', 'お気に入り', favs[favs.length - 1], 'heart'),
          photoTile('#/trash', '最近削除した項目', trashed[trashed.length - 1], 'trash'),
        ),
      ),
      section(
        'albums',
        '共有アルバム',
        null,
        shelf(...albumTiles, newTile),
        glassButton('新規共有アルバム', () => newAlbumSheet(), 'plus', 'small'),
      ),
    )
  }
  update()
  const el = h('div', {}, root, tabbar('collections', () => pickFiles('lib')))
  return { el, update }
}
