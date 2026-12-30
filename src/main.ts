// 起動と画面の切り替え。画面は hash で開ける（#/、#/c、#/fav、#/trash、#/a/<アルバム>、#/v/<場所>/<写真>、#/m/<年>）。

import './app.css'
import './desktop.css'
import { button, h, replaceChildren } from './lib/dom'
import { currentPubkey, signOut } from './lib/keys'
import { watchOtherTabs } from './lib/other-tab'
import { followKeyboard } from './lib/keyboard'
import { deskMode, onDeskChange } from './lib/desk'
import { startShortcuts } from './lib/shortcuts'
import { otherPubkey } from './lib/signer'
import { unlock } from './lib/unlock'
import {
  findItem,
  invitesCount,
  canRemove,
  isPosted,
  itemsOf,
  libraryView,
  load,
  readLink,
  refreshIfStale,
  setFavorite,
  signOutAndForget,
  start,
  state,
  subscribe,
  restore,
  visit,
  visiting,
  type FileItem,
  type Item,
  type LibItem,
  type SharedItem,
} from './lib/store'
import { errorSheet, isUserCancel, nameOf, transition } from './ui/common'
import { largeHeader } from './ui/bars'
import { memoriesOf } from './lib/memories'
import { collectionsScreen } from './ui/collections'
import { memoryScreen } from './ui/memory'
import { deleteAsk, photosScreen, purgeAsk, removeAsk, shareItems } from './ui/photos'
import { act, confirmAction, maybeConfirmSend } from './ui/sheets'
import { sideNav } from './ui/side'
import { followSigner } from './ui/other-signin'
import { signinScreen } from './ui/signin'
import { viewerScreen } from './ui/viewer'

const app = document.getElementById('app')!

type Route =
  | { name: 'photos'; scope: string }
  | { name: 'collections' }
  | { name: 'viewer'; scope: string; id: string }
  | { name: 'memory'; year: number }

function route(): Route {
  const hash = location.hash.replace(/^#/, '') || '/'
  let m: RegExpExecArray | null
  if (hash === '/c') return { name: 'collections' }
  if (hash === '/fav') return { name: 'photos', scope: 'fav' }
  if (hash === '/trash') return { name: 'photos', scope: 'trash' }
  if ((m = /^\/m\/(\d{4})$/.exec(hash))) return { name: 'memory', year: Number(m[1]) }
  if ((m = /^\/a\/([0-9a-f]{64}|naddr1[0-9a-z]+)$/.exec(hash))) return { name: 'photos', scope: m[1]! }
  if ((m = /^\/v\/(lib|fav|trash|[0-9a-f]{64}|naddr1[0-9a-z]+)\/([0-9a-f]{32})$/.exec(hash))) return { name: 'viewer', scope: m[1]!, id: m[2]! }
  return { name: 'photos', scope: 'lib' }
}

const backOf = (scope: string) => (scope === 'lib' ? '#/' : scope === 'fav' ? '#/fav' : scope === 'trash' ? '#/trash' : `#/a/${scope}`)

interface Screen {
  el: HTMLElement
  update?: () => void
  destroy?: () => void
  restoreScroll?: (y: number) => void
}

/** 画面いっぱいに重なる画面（写真を見る、メモリー）の screenKey か。 */
const isFull = (key: string) => key.startsWith('viewer') || key.startsWith('#/m/')

let screen: Screen | null = null
let screenKey = ''
const scrolls = new Map<string, number>()

function viewer(scope: string, id: string): Screen {
  const items = itemsOf(scope)
  const album = state.albums.get(scope)
  const back = backOf(scope)
  const v = viewerScreen(scope, items, id, back, {
    share: (i) => void shareItems([i]),
    favorite:
      scope === 'lib' || scope === 'fav' ? (i) => void (!isPosted(i) && act(() => setFavorite(i as LibItem | FileItem, !i.photo.fav))) : undefined,
    remove:
      scope === 'trash'
        ? (i) => void purgeAsk([i as LibItem])
        : album
          ? (i) => void removeAsk(album, [i as SharedItem])
          : (i) => {
              if (isPosted(i)) return
              if (i.photo.src) void deleteAsk([i as FileItem])
              else confirmAction(null, '写真を削除', () => void deleteAsk([i as LibItem]), true)
            },
    removable: album ? (i) => canRemove(i as SharedItem) : undefined,
    restore: scope === 'trash' ? (i) => void act(() => restore([i as LibItem])) : undefined,
    byline: album ? (i) => (i.author === state.me ? null : nameOf(i.author)) : (i) => (isPosted(i) ? '投稿' : null),
  })
  return {
    el: v.el,
    destroy: v.destroy,
    update() {
      const next = itemsOf(scope)
      const cur = v.current()
      if (!cur || !next.some((i: Item) => i.id === cur.id)) {
        // 消した写真なら、隣の写真か、格子へ戻る
        if (!next.length) return void (location.hash = back)
        const idx = Math.min(items.findIndex((i) => i.id === cur?.id), next.length - 1)
        const n = next[Math.max(0, idx)]!
        history.replaceState(history.state, '', `#/v/${scope}/${n.id}`)
        render(true)
        return
      }
      if (next.length !== items.length) {
        render(true)
        return
      }
      v.refresh(next)
    },
  }
}

/**
 * 写真を見る画面とメモリーは、元の画面（格子）の上に重ねる。元の画面は壊さずに残し、戻るときはそのまま見せる
 * （作り直すと格子の写真を読み直し、位置も動いて、ちらつく）。
 */
let base: { screen: Screen; key: string; y: number } | null = null

function setUnder(el: HTMLElement, under: boolean) {
  el.inert = under
  if (under) el.setAttribute('aria-hidden', 'true')
  else el.removeAttribute('aria-hidden')
}

function dropBase() {
  if (!base) return
  base.screen.destroy?.()
  base.screen.el.remove()
  base = null
}

// パソコンでは、左に行き先を並べる（foundation.desktop）。写真を見る画面とメモリーは、その上にも重なる
const side = sideNav()

function placeSide(r: Route | null) {
  const root = document.documentElement
  if (!r || deskMode() === 'one') {
    side.el.remove()
    delete root.dataset.desk
    return
  }
  root.dataset.desk = 'two'
  const full = r.name === 'viewer' || r.name === 'memory'
  side.el.inert = full
  if (!full || !side.el.isConnected) side.update(r.name === 'photos' || r.name === 'viewer' ? backOf(r.scope) : '#/c')
  if (!side.el.isConnected) app.before(side.el)
}

/** 共有リンクのアルバムが届くまでの画面。届いたら、アルバムの画面に作り直す。 */
function waitScreen(id: string, coord: string): Screen {
  const back = state.me ? { href: '#/c', label: 'コレクション' } : undefined
  const el = h('main', { class: 'photos' }, largeHeader({ title: '共有アルバム', back, overPhotos: true }))
  let gone = false
  return {
    el,
    update() {
      if (gone) return
      if (state.albums.has(id)) render(true)
      else if (!visiting(coord)) {
        gone = true
        errorSheet('共有アルバムを開けませんでした。もう一度お試しください。')
        location.hash = state.me ? '#/c' : '#/'
      }
    },
  }
}

/**
 * サインインしていないとき：共有リンクのアルバムと、その写真を見る画面だけ。ほかの場所と、
 * 「サインイン」を押したあと（履歴に印を付ける。戻ればアルバムへ）は、初回の画面。
 */
const isLinkRoute = (r: Route) => (r.name === 'photos' || r.name === 'viewer') && !!readLink(r.scope)
// 共有リンクの画面の「サインイン」（src/ui/photos.ts）
window.addEventListener('photo:signin', () => {
  if (state.me) return
  history.pushState({ ...(history.state ?? {}), signin: true }, '', location.href)
  render(true)
})

function showSignin() {
  if (document.body.dataset.screen === 'signin' && app.querySelector('main.signin')) return
  placeSide(null)
  dropBase()
  screen?.destroy?.()
  screen = null
  screenKey = ''
  signinScreen(begin)
}

window.addEventListener('popstate', () => {
  if (!state.me) render(true)
})

function render(force = false) {
  const r = route()
  if (!state.me && (history.state?.signin === true || !isLinkRoute(r))) return showSignin()
  placeSide(state.me ? r : null)
  const key = r.name === 'viewer' ? `viewer:${r.scope}` : location.hash || '#/'
  if (!force && screen && key === screenKey) {
    screen.update?.()
    lockPill()
    return
  }
  const full = r.name === 'viewer' || r.name === 'memory'
  // 重ねた画面を閉じて、下に残した画面へ戻る
  if (!full && base && base.key === key && screen && isFull(screenKey)) {
    screen.destroy?.()
    screen.el.remove()
    screen = base.screen
    screenKey = base.key
    const y = base.y
    base = null
    setUnder(screen.el, false)
    document.body.dataset.screen = r.name
    screen.update?.()
    window.scrollTo(0, y)
    lockPill()
    return
  }
  if (screen && !isFull(screenKey)) scrolls.set(screenKey, window.scrollY)
  if (full && screen && !isFull(screenKey)) {
    // 元の画面を下に残す
    dropBase()
    base = { screen, key: screenKey, y: window.scrollY }
    setUnder(screen.el, true)
  } else {
    screen?.destroy?.()
    if (screen && full) screen.el.remove()
    if (!full) dropBase()
  }
  screen = null
  screenKey = key
  document.body.dataset.screen = r.name
  let next: Screen
  if (r.name === 'viewer') {
    if (!findItem(r.scope, r.id)) {
      location.hash = backOf(r.scope)
      return
    }
    next = viewer(r.scope, r.id)
  } else if (r.name === 'memory') {
    const memory = memoriesOf(libraryView()).find((m) => m.year === r.year)
    if (!memory) {
      location.hash = '#/c'
      return
    }
    next = memoryScreen(memory, '#/c', { share: (i) => void shareItems([i]) })
  } else if (r.name === 'collections') next = collectionsScreen(onSignOut)
  else {
    if (!['lib', 'fav', 'trash'].includes(r.scope) && !state.albums.has(r.scope)) {
      // 共有リンク：リレーの手がかりを覚えて、手がかりのない場所に置き換える。届くまでは見出しだけ
      const link = readLink(r.scope)
      if (!link) {
        location.hash = '#/c'
        return
      }
      visit(link)
      if (link.id !== r.scope) {
        history.replaceState(history.state, '', `#/a/${link.id}`)
        return render(true)
      }
      next = waitScreen(link.id, link.coord)
    } else next = photosScreen(r.scope)
  }
  screen = next
  if (base) app.append(next.el)
  else replaceChildren(app, next.el)
  const y = scrolls.get(key)
  if (!full && y !== undefined && next.restoreScroll) next.restoreScroll(y)
  else if (r.name === 'collections') window.scrollTo(0, y ?? 0)
  lockPill()
}

/** 新しい記録を開くのに Face ID が要るとき、押せる1つのボタン（押した処理の中で Face ID を出す）。 */
let pill: HTMLElement | null = null
function lockPill() {
  const name = route().name
  const want = state.locked && name !== 'viewer' && name !== 'memory'
  if (!want) {
    pill?.remove()
    pill = null
    return
  }
  if (pill?.isConnected) return
  pill = button({ class: 'glass-button capsule unlock', onclick: () => void unlock().catch(() => {}) }, otherPubkey() ? '前の写真を開く' : 'Face IDで開く')
  app.append(pill)
}

async function onSignOut() {
  confirmAction(null, 'サインアウト', () => {
    const me = state.me
    signOut()
    placeSide(null)
    dropBase()
    screen = null
    screenKey = ''
    void (me ? signOutAndForget(me) : Promise.resolve()).then(() => {
      location.hash = '#/'
      signinScreen(begin)
    })
  })
}

function begin(pubkey: string) {
  void start(pubkey).then(() => {
    dropBase()
    screenKey = ''
    render(true)
    stamp()
    void load()
  })
}

/**
 * 履歴の項目に印を付ける。印のある項目に hashchange で来たら、戻る・進む（Safari の端からのスワイプを含む）。
 * そのときは画面の切り替えの動きを付けない：Safari が自分の動きを見せたあとに重ねると、ちらつく。
 */
let seq = 0
function stamp() {
  if (typeof history.state?.photo !== 'number') history.replaceState({ ...(history.state ?? {}), photo: ++seq }, '')
}
const isTraverse = () => typeof history.state?.photo === 'number'

window.addEventListener('hashchange', () => {
  const r = route()
  const full = r.name === 'viewer' || r.name === 'memory'
  if (full !== isFull(screenKey) && !isTraverse()) transition(() => render())
  else render()
  stamp()
})

subscribe(() => {
  if (document.querySelector('dialog[open]')) pendingRender = true
  else render()
  maybeConfirmSend()
  badge()
})

let pendingRender = false
document.addEventListener(
  'close',
  () => {
    if (!pendingRender) return
    pendingRender = false
    requestAnimationFrame(() => {
      render()
      maybeConfirmSend()
    })
  },
  true,
)

/** 参加の知らせの数を、アプリのバッジに（使えるときだけ）。 */
function badge() {
  const n = invitesCount()
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
  void (n ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {})
}

const wake = () => {
  if (document.visibilityState === 'visible') refreshIfStale()
}
document.addEventListener('visibilitychange', wake)
window.addEventListener('pageshow', wake)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js')
}

followKeyboard()
followSigner()
watchOtherTabs(currentPubkey)

onDeskChange(() => placeSide(state.me ? route() : null))
startShortcuts({
  // 写真を見る画面とメモリーのキー（← → Esc など）は、その画面が受け持つ
  back: () => (isFull(screenKey) ? null : app.querySelector<HTMLElement>('.large-header .back')),
  create: () => (isFull(screenKey) ? null : app.querySelector<HTMLElement>('.tab-add')),
})

// 未処理の失敗は、Face ID を閉じたもの以外は黙って捨てない（画面には各操作が1文で出す）
window.addEventListener('unhandledrejection', (e) => {
  if (isUserCancel(e.reason)) e.preventDefault()
})

const me = currentPubkey()
if (me) begin(me)
else {
  replaceChildren(app, h('div'))
  render(true)
}
