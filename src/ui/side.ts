// パソコンの、行き先の列（foundation.desktop）。iPhone の下のタブと、コレクションのピン留め・共有アルバムを、同じ言葉で縦に並べる。

import { h, replaceChildren } from '../lib/dom'
import { icon } from '../lib/icons'
import { albumName, visibleAlbums } from '../lib/store'

const item = (href: string, title: string, iconName: string, current: string) =>
  h('a', { class: 'side-item', href, 'aria-current': href === current ? 'page' : null }, icon(iconName), h('span', {}, title))

export function sideNav() {
  const el = h('nav', { class: 'side', 'aria-label': '写真' })
  let sig = ''
  /** いま開いている場所に印を付ける。中身が変わらなければ、作り直さない。 */
  const update = (current: string) => {
    const albums = visibleAlbums().map((a) => ({ href: `#/a/${a.id}`, name: albumName(a) }))
    const next = JSON.stringify([current, albums])
    if (next === sig) return
    sig = next
    replaceChildren(
      el,
      item('#/', 'ライブラリ', 'library', current),
      item('#/c', 'コレクション', 'collections', current),
      h('h2', { class: 'side-title' }, 'ピン留め'),
      item('#/fav', 'お気に入り', 'heart', current),
      item('#/trash', '最近削除した項目', 'trash', current),
      albums.length ? h('h2', { class: 'side-title' }, '共有アルバム') : null,
      albums.map((a) => item(a.href, a.name, 'album', current)),
    )
  }
  return { el, update }
}
