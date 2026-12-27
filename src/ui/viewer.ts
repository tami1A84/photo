// 写真を見る画面（pattern.viewer）。地はいつも黒。横に払って前後の写真へ（scroll-snap）。
// 2本の指でつまむと拡大（Safari の GestureEvent）、2回たたくと拡大と元の大きさを行き来する。1回たたくとバーを隠す。

import { button, h } from '../lib/dom'
import { isDesktop, tip } from '../lib/desk'
import { icon } from '../lib/icons'
import { fullUrl, thumbUrl, type Item } from '../lib/store'

/** 写真が読めるか、画面の外で確かめる（読めない URL で、出ている写真を消さないように）。 */
function loads(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const probe = new Image()
    probe.referrerPolicy = 'no-referrer'
    probe.decoding = 'async'
    probe.onload = () => resolve(url)
    probe.onerror = () => reject(new Error('image'))
    probe.src = url
  })
}

export interface ViewerActions {
  share: (item: Item) => void
  favorite?: (item: Item) => void
  remove?: (item: Item) => void
  /** 外せる写真か（なければ、いつも外せる） */
  removable?: (item: Item) => boolean
  restore?: (item: Item) => void
  byline?: (item: Item) => string | null
}

const when = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' })
const time = new Intl.DateTimeFormat('ja-JP', { hour: 'numeric', minute: '2-digit' })

export function viewerScreen(scope: string, items: Item[], startId: string, backHref: string, actions: ViewerActions) {
  let index = Math.max(0, items.findIndex((i) => i.id === startId))
  const title = h('span', { class: 'v-date' })
  const sub = h('span', { class: 'v-time' })
  const top = h(
    'header',
    { class: 'v-top' },
    h('a', { class: 'glass-button round dark', href: backHref, 'aria-label': '戻る', title: tip('戻る', 'Esc') }, icon('back')),
    h('div', { class: 'v-title' }, title, sub),
    h('span'),
  )
  // Nostr に投稿した写真は、見る・共有するだけ（お気に入り・削除・復元は出さない）
  const readOnly = (i: Item | undefined) => i?.scope === 'posted'
  const fav = actions.favorite
    ? button({ class: 'v-action', 'aria-label': 'お気に入り', title: 'お気に入り', onclick: () => actions.favorite!(items[index]!) }, icon('heart'))
    : null
  const restoreBtn = actions.restore
    ? button({ class: 'v-action', 'aria-label': '復元', title: '復元', onclick: () => actions.restore!(items[index]!) }, icon('restore'))
    : null
  const removeBtn = actions.remove
    ? button({ class: 'v-action', 'aria-label': '削除', title: '削除', onclick: () => actions.remove!(items[index]!) }, icon('trash'))
    : null
  const bottom = h(
    'nav',
    { class: 'v-bottom' },
    h(
      'div',
      { class: 'glass-capsule dark v-actions' },
      button({ class: 'v-action', 'aria-label': '共有', title: '共有', onclick: () => actions.share(items[index]!) }, icon('share')),
      fav,
      restoreBtn,
      removeBtn,
    ),
  )

  const track = h('div', { class: 'v-track' })
  const slides = items.map((item) => slide(item))
  track.append(...slides)

  const step = (delta: 1 | -1) => track.scrollBy({ left: delta * track.clientWidth, behavior: 'smooth' })
  // マウスでは横に払えないので、パソコンだけ、両端に前後のボタンを置く（foundation.desktop）
  const prevBtn = isDesktop() ? button({ class: 'v-step prev', 'aria-label': '前の写真', title: tip('前の写真', '←'), onclick: () => step(-1) }, icon('back')) : null
  const nextBtn = isDesktop() ? button({ class: 'v-step next', 'aria-label': '次の写真', title: tip('次の写真', '→'), onclick: () => step(1) }, icon('chevron')) : null

  const root = h('div', { class: 'viewer', role: 'dialog', 'aria-label': '写真' }, track, prevBtn, nextBtn, top, bottom)

  function sync() {
    const item = items[index]
    if (!item) return
    const d = new Date(item.photo.taken * 1000)
    title.textContent = when.format(d)
    if (prevBtn) prevBtn.hidden = index === 0
    if (nextBtn) nextBtn.hidden = index === items.length - 1
    const by = actions.byline?.(item)
    sub.textContent = by ? `${time.format(d)}・${by}` : time.format(d)
    for (const b of [fav, restoreBtn, removeBtn]) if (b) b.hidden = readOnly(item)
    if (removeBtn && actions.removable) removeBtn.hidden = !actions.removable(item)
    if (fav) {
      const on = !!item.photo.fav
      fav.classList.toggle('on', on)
      fav.setAttribute('aria-pressed', String(on))
    }
    history.replaceState(history.state, '', `#/v/${scope}/${item.id}`)
    for (const k of [index - 1, index, index + 1]) load(k)
  }

  function load(k: number) {
    const s = slides[k]
    const item = items[k]
    if (!s || !item || s.dataset.loaded) return
    s.dataset.loaded = '1'
    const img = s.querySelector('img')!
    // 読めたものだけを出す。大きい写真が読めなければ、並べる写真のまま。どちらも読めなければ、ないことを出す
    let failed = 0
    const fail = () => ++failed === 2 && s.classList.add('missing')
    void thumbUrl(item.photo)
      .then(loads)
      .then((u) => {
        if (!img.dataset.full) img.src = u
      }, fail)
    const full = (again: boolean) =>
      void fullUrl(item.photo)
        .then(loads)
        .then(
          (u) => {
            img.dataset.full = '1'
            img.src = u
            s.classList.remove('missing')
          },
          () => {
            if (!again) fail()
            // 回線が戻ったら、もう一度だけ取りに行く
            window.addEventListener('online', () => full(true), { once: true })
          },
        )
    full(false)
  }

  // 払って止まったところの写真
  let raf = 0
  track.addEventListener('scroll', () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      const k = Math.round(track.scrollLeft / Math.max(1, track.clientWidth))
      if (k !== index && items[k]) {
        resetZoom(slides[index])
        index = k
        sync()
      }
    })
  })

  function slide(item: Item): HTMLElement {
    const known = item.photo.full.w > 1 && item.photo.full.h > 1
    const img = h('img', {
      alt: '',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
      ...(known ? { width: item.photo.full.w, height: item.photo.full.h } : {}),
    })
    const zoom = h('div', { class: 'v-zoom' }, img)
    const s = h('div', { class: 'v-slide' }, zoom)
    let scale = 1
    let base = 1
    const setScale = (n: number, cx?: number, cy?: number) => {
      const prev = scale
      scale = Math.min(5, Math.max(1, n))
      const zoomed = scale > 1.01
      s.classList.toggle('zoomed', zoomed)
      track.classList.toggle('locked', zoomed)
      zoom.style.setProperty('--z', String(scale))
      if (cx !== undefined && cy !== undefined && prev !== scale) {
        // 指のあいだを中心に広げる
        const r = s.getBoundingClientRect()
        const x = (s.scrollLeft + cx - r.left) * (scale / prev) - (cx - r.left)
        const y = (s.scrollTop + cy - r.top) * (scale / prev) - (cy - r.top)
        s.scrollTo(x, y)
      }
      if (!zoomed) s.scrollTo(0, 0)
    }
    s.addEventListener('gesturestart', (e) => {
      e.preventDefault()
      base = scale
    })
    s.addEventListener('gesturechange', (e) => {
      e.preventDefault()
      const g = e as unknown as { scale: number; clientX: number; clientY: number }
      setScale(base * g.scale, g.clientX, g.clientY)
    })
    s.addEventListener('gestureend', (e) => e.preventDefault())
    // 1回は バーを隠す、2回は拡大
    let lastTap = 0
    let tapTimer = 0
    s.addEventListener('click', (e) => {
      const t = Date.now()
      if (t - lastTap < 300) {
        clearTimeout(tapTimer)
        lastTap = 0
        setScale(scale > 1.01 ? 1 : 2.5, e.clientX, e.clientY)
        return
      }
      lastTap = t
      tapTimer = window.setTimeout(() => root.classList.toggle('bare'), 300)
    })
    ;(s as HTMLElement & { reset?: () => void }).reset = () => setScale(1)
    return s
  }

  function resetZoom(s: HTMLElement | undefined) {
    ;(s as (HTMLElement & { reset?: () => void }) | undefined)?.reset?.()
  }

  // 下へ払って閉じる（拡大していないとき）
  let startY = 0
  let startX = 0
  root.addEventListener('touchstart', (e) => {
    startY = e.touches[0]!.clientY
    startX = e.touches[0]!.clientX
  }, { passive: true })
  root.addEventListener('touchend', (e) => {
    if (track.classList.contains('locked')) return
    const t = e.changedTouches[0]!
    const dy = t.clientY - startY
    if (dy > 120 && Math.abs(t.clientX - startX) < dy / 2) location.hash = backHref
  })

  // 矢印のキー（Mac）
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'ArrowRight') step(1)
    else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === 'Escape') location.hash = backHref
  }
  document.addEventListener('keydown', onKey)

  requestAnimationFrame(() => {
    track.scrollLeft = index * track.clientWidth
    sync()
  })

  return {
    el: root,
    destroy: () => document.removeEventListener('keydown', onKey),
    /** 中身が変わったとき（お気に入り、削除） */
    refresh(next: Item[]) {
      const cur = items[index]
      if (!cur) return
      const same = next.find((i) => i.id === cur.id)
      if (same) {
        items[index] = same
        sync()
      }
    },
    current: () => items[index] ?? null,
  }
}
