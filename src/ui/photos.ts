// 写真が並ぶ画面：ライブラリ、お気に入り、最近削除した項目、共有アルバム（pattern.library、pattern.album）。

import {
  albumItems,
  albumLink,
  albumName,
  canLink,
  canRemove,
  deleteItems,
  fileOf,
  isFile,
  isInvited,
  isPosted,
  itemsOf,
  joinAlbum,
  pendingFor,
  purge,
  restore,
  removeFromAlbum,
  state,
  type Album,
  type FileItem,
  type Item,
  type LibItem,
  type SharedItem,
} from '../lib/store'
import { button, h } from '../lib/dom'
import { glassButton, largeHeader, selectionBar, tabbar } from './bars'
import { copyNear, errorSheet, homeScreenNotice, isUserCancel } from './common'
import { grid } from './grid'
import { act, confirmAction, openAddPhotos, openAlbumPicker, openMembers, openPending, pickFiles } from './sheets'

export type Scope = 'lib' | 'fav' | 'trash' | string

const count = (n: number) => `${n.toLocaleString('ja-JP')} 項目`

export function titleOf(scope: Scope): string {
  if (scope === 'lib') return 'ライブラリ'
  if (scope === 'fav') return 'お気に入り'
  if (scope === 'trash') return '最近削除した項目'
  const a = state.albums.get(scope)
  return a ? albumName(a) : '共有アルバム'
}

/** 共有シートに写真を渡す（「画像を保存」で iPhone の写真にも入る）。 */
export async function shareItems(items: Item[]) {
  if (!items.length) return
  try {
    const files = await Promise.all(items.slice(0, 30).map(fileOf))
    if (navigator.canShare?.({ files })) await navigator.share({ files })
    else
      for (const f of files) {
        const url = URL.createObjectURL(f)
        h('a', { href: url, download: f.name }).click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
  } catch (e) {
    if (isUserCancel(e)) return
    // 公開の写真のサーバーが取りに行くのを断るときは、写真の URL を渡す
    if (items.every((i) => i.photo.src) && navigator.share) {
      const urls = items.slice(0, 30).map((i) => i.photo.src!)
      try {
        await navigator.share(urls.length === 1 ? { url: urls[0]! } : { text: urls.join('\n') })
        return
      } catch (e2) {
        if (isUserCancel(e2)) return
      }
    }
    errorSheet('写真を開けませんでした。もう一度お試しください。')
  }
}

/** 共有アルバムのリンクを、共有シートに渡す（使えないときはコピー）。開いた人をメンバーにはしない。 */
export async function shareLink(a: Album, anchor: HTMLElement) {
  const url = albumLink(a)
  try {
    if (navigator.share) await navigator.share({ title: albumName(a), url })
    else await copyNear(anchor, url)
  } catch (e) {
    if ((e as { name?: string })?.name !== 'AbortError') await copyNear(anchor, url)
  }
}

export function photosScreen(scope: Scope) {
  const album: Album | null = state.albums.get(scope) ?? null
  // サインインしていない人（共有リンクで開いた）：見て、写真を開き、リンクを渡すだけ
  const guest = !state.me
  const g = grid({
    onOpen: (item) => (location.hash = `#/v/${scope}/${item.id}`),
    onPending: (p) => openPending(p),
    onSelect: () => renderBottom(),
  })
  let selecting = false
  const headerSlot = h('div')
  const bottomSlot = h('div')
  const notice = scope === 'lib' ? homeScreenNotice() : null
  const root = h('main', { class: 'photos', 'data-scope': scope }, headerSlot, g.el, notice, bottomSlot)

  const items = () => itemsOf(scope)
  const target = scope === 'lib' || album ? scope : null
  // 共有リンクで開いた人：招かれていれば「参加」、ほかの人は見るだけ
  const join = (thenAdd: boolean) =>
    void act(() => joinAlbum(album!), '参加できませんでした。もう一度お試しください。').then((ok) => ok && thenAdd && openAddPhotos(album!))
  const add = () => {
    if (album && !album.coord) errorSheet('暗号化した前の共有アルバムには、写真を足せません。')
    else if (album?.visitor) isInvited(album) ? join(true) : errorSheet('メンバーではないので、写真を足せません。')
    else if (album) openAddPhotos(album)
    else pickFiles('lib')
  }

  // 見出しと下のタブは、中身が変わらなければ作り直さない。ぼかし（backdrop-filter）の層を作り直すと、
  // Safari では1コマぼかしのない絵が出て、ちらつく（スワイプで戻ったときに目立つ）。
  let headerSig = ''
  let bottomSig = ''

  function renderHeader() {
    const list = items()
    const sig = JSON.stringify([titleOf(scope), list.length, selecting, album?.id ?? null, !!album?.visitor])
    if (sig === headerSig) return
    headerSig = sig
    const right: (HTMLElement | null)[] = []
    if (album && canLink(album)) {
      const b: HTMLElement = glassButton('リンクを共有', () => void shareLink(album, b), 'share')
      right.push(b)
    }
    if (album && !album.visitor) right.push(glassButton('メンバー', () => openMembers(album), 'people'))
    if (list.length && !guest)
      right.push(
        glassButton(selecting ? 'キャンセル' : '選択', () => {
          selecting = !selecting
          g.setSelecting(selecting)
          renderHeader()
          renderBottom()
        }),
      )
    const back = scope === 'lib' || guest ? undefined : { href: '#/c', label: 'コレクション' }
    headerSlot.replaceChildren(
      largeHeader({ title: titleOf(scope), sub: list.length ? count(list.length) : null, back, right, overPhotos: true }),
    )
  }

  function chosen(): Item[] {
    const keys = g.selected()
    return items().filter((i) => keys.has(`${i.scope}/${i.id}`))
  }

  function endSelect() {
    selecting = false
    g.setSelecting(false)
    renderHeader()
    renderBottom()
  }

  function renderBottom() {
    if (!selecting) {
      const invited = !!album?.visitor && isInvited(album)
      const sig = `tabs:${invited}:${guest}`
      if (bottomSig === sig) return
      bottomSig = sig
      if (guest)
        return void bottomSlot.replaceChildren(
          button({ class: 'glass-button capsule unlock', onclick: () => window.dispatchEvent(new Event('photo:signin')) }, 'サインイン'),
        )
      bottomSlot.replaceChildren(
        scope === 'trash' ? h('span') : tabbar(scope === 'lib' ? 'lib' : 'collections', add),
        ...(invited ? [button({ class: 'glass-button capsule unlock', onclick: () => join(false) }, '参加')] : []),
      )
      return
    }
    bottomSig = ''
    const n = g.selected().size
    if (scope === 'trash')
      bottomSlot.replaceChildren(
        selectionBar(n, [
          { label: '復元', icon: 'restore', onclick: () => void act(() => restore(chosen() as LibItem[]).then(endSelect), '復元できませんでした。もう一度お試しください。') },
          {
            label: '削除',
            icon: 'trash',
            destructive: true,
            onclick: () => void purgeAsk(chosen() as LibItem[]).then((ok) => ok && endSelect()),
          },
        ]),
      )
    else if (album)
      bottomSlot.replaceChildren(
        selectionBar(n, [
          { label: '共有', icon: 'share', onclick: () => void shareItems(chosen()) },
          {
            label: 'アルバムから外す',
            icon: 'trash',
            destructive: true,
            disabled: !chosen().every((i) => canRemove(i as SharedItem)),
            onclick: () => void removeAsk(album, chosen() as SharedItem[]).then((ok) => ok && endSelect()),
          },
        ]),
      )
    else
      bottomSlot.replaceChildren(
        selectionBar(n, [
          { label: '共有', icon: 'share', onclick: () => void shareItems(chosen()) },
          { label: '共有アルバムに追加', icon: 'album', onclick: () => openAlbumPicker(chosen(), endSelect) },
          {
            label: '削除',
            icon: 'trash',
            destructive: true,
            // 投稿した写真は、ここから消さない（「ポスト」か「リレー」で）
            disabled: chosen().some(isPosted),
            onclick: () => void deleteAsk(chosen() as (LibItem | FileItem)[]).then((ok) => ok && endSelect()),
          },
        ]),
      )
  }

  let first = true
  let toEnd = 0
  function update() {
    g.update(items(), target ? pendingFor(target) : [])
    renderHeader()
    if (!selecting) renderBottom()
    if (first && scope !== 'trash') {
      first = false
      toEnd = requestAnimationFrame(() => g.scrollToEnd())
    }
  }
  update()
  return { el: root, update, restoreScroll(y: number) {
      // 下の端へ動かす予約を取り消してから、前の位置へ（取り消さないと、戻った直後に下の端へ飛ぶ）
      first = false
      cancelAnimationFrame(toEnd)
      window.scrollTo(0, y)
    },
  }
}

const GONE = 'リレーから消し、写真のサーバーにも削除を依頼します。すでに受け取った人の手元からは消えないことがあります。'

/** ライブラリから削除。公開した写真は、戻せないので確かめる。前の暗号化した写真だけなら「最近削除した項目」へ。 */
export function deleteAsk(items: (LibItem | FileItem)[]): Promise<boolean> {
  const go = () => act(() => deleteItems(items), '削除できませんでした。もう一度お試しください。')
  if (!items.some(isFile)) return go()
  return new Promise((resolve) => confirmAction(GONE, `${items.length}枚の写真を削除`, () => void go().then(resolve), true))
}

/** 完全に削除（最近削除した項目から）。 */
export function purgeAsk(items: LibItem[]): Promise<boolean> {
  if (!items.length) return Promise.resolve(false)
  return new Promise((resolve) =>
    confirmAction(
      GONE,
      `${items.length}枚の写真を削除`,
      () => void act(() => purge(items), '削除できませんでした。もう一度お試しください。').then(resolve),
      true,
    ),
  )
}

export function removeAsk(a: Album, items: SharedItem[]): Promise<boolean> {
  if (!items.length) return Promise.resolve(false)
  return new Promise((resolve) =>
    confirmAction(null, `${items.length}枚をアルバムから外す`, () => void act(() => removeFromAlbum(a, items), '外せませんでした。もう一度お試しください。').then(resolve), true),
  )
}

export { albumItems }
