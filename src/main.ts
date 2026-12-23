// 起動と画面の切り替え。画面は hash で開ける（#/、#/c、#/fav、#/trash、#/a/<アルバム>、#/v/<場所>/<写真>、#/m/<年>）。

import './app.css'
import { button, h, replaceChildren } from './lib/dom'
import { currentPubkey, signOut } from './lib/keys'
import { followKeyboard } from './lib/keyboard'
import { unlock } from './lib/unlock'
import {
  findItem,
  invitesCount,
  isPosted,
  itemsOf,
  libraryView,
  load,
  refreshIfStale,
  setFavorite,
  signOutAndForget,
  start,
  state,
  subscribe,
  trash,
  restore,
  type Item,
  type LibItem,
  type SharedItem,
} from './lib/store'
import { isUserCancel, nameOf, transition } from './ui/common'
import { memoriesOf } from './lib/memories'
import { collectionsScreen } from './ui/collections'
import { memoryScreen } from './ui/memory'
import { photosScreen, purgeAsk, removeAsk, shareItems } from './ui/photos'
import { act, confirmAction, maybeConfirmSend } from './ui/sheets'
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
  if ((m = /^\/a\/([0-9a-f]{64})$/.exec(hash))) return { name: 'photos', scope: m[1]! }
  if ((m = /^\/v\/(lib|fav|trash|[0-9a-f]{64})\/([0-9a-f]{32})$/.exec(hash))) return { name: 'viewer', scope: m[1]!, id: m[2]! }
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
      scope === 'lib' || scope === 'fav' ? (i) => void (!isPosted(i) && act(() => setFavorite(i as LibItem, !i.photo.fav))) : undefined,
    remove:
      scope === 'trash'
        ? (i) => void purgeAsk([i as LibItem])
        : album
          ? (i) => void removeAsk(album, [i as SharedItem])
          : (i) =>
              !isPosted(i) &&
              confirmAction(null, '写真を削除', () => void act(() => trash([i as LibItem]), '削除できませんでした。もう一度お試しください。'), true),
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
        history.replaceState(null, '', `#/v/${scope}/${n.id}`)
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

function render(force = false) {
  if (!state.me) return
  const r = route()
  const key = r.name === 'viewer' ? `viewer:${r.scope}` : location.hash || '#/'
  if (!force && screen && key === screenKey) {
    screen.update?.()
    lockPill()
    return
  }
  if (screen && !isFull(screenKey)) scrolls.set(screenKey, window.scrollY)
  screen?.destroy?.()
  screenKey = key
  document.body.dataset.screen = r.name
  if (r.name === 'viewer') {
    if (!findItem(r.scope, r.id)) {
      location.hash = backOf(r.scope)
      return
    }
    screen = viewer(r.scope, r.id)
  } else if (r.name === 'memory') {
    const memory = memoriesOf(libraryView()).find((m) => m.year === r.year)
    if (!memory) {
      location.hash = '#/c'
      return
    }
    screen = memoryScreen(memory, '#/c', { share: (i) => void shareItems([i]) })
  } else if (r.name === 'collections') screen = collectionsScreen(onSignOut)
  else {
    if (r.scope.length === 64 && !state.albums.has(r.scope)) {
      location.hash = '#/c'
      return
    }
    screen = photosScreen(r.scope)
  }
  replaceChildren(app, screen.el)
  const y = scrolls.get(key)
  if (y !== undefined && screen.restoreScroll) screen.restoreScroll(y)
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
  pill = button({ class: 'glass-button capsule unlock', onclick: () => void unlock().catch(() => {}) }, 'Face IDで開く')
  app.append(pill)
}

async function onSignOut() {
  confirmAction(null, 'サインアウト', () => {
    const me = state.me
    signOut()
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
    screenKey = ''
    render(true)
    void load()
  })
}

window.addEventListener('hashchange', () => {
  const r = route()
  const full = r.name === 'viewer' || r.name === 'memory'
  if (full !== isFull(screenKey)) transition(() => render())
  else render()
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

// 未処理の失敗は、Face ID を閉じたもの以外は黙って捨てない（画面には各操作が1文で出す）
window.addEventListener('unhandledrejection', (e) => {
  if (isUserCancel(e.reason)) e.preventDefault()
})

const me = currentPubkey()
if (me) begin(me)
else {
  replaceChildren(app, h('div'))
  signinScreen(begin)
}
