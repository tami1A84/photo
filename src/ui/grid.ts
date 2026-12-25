// 写真の格子（pattern.library）。古いものが上、新しいものが下。写真は画面に近づいたときだけ取りに行く。
// 2本の指でつまむと、列の数が変わる（Safari の GestureEvent。Mac のトラックパッドでも同じ）。

import { button, h } from '../lib/dom'
import { icon } from '../lib/icons'
import { thumbUrl, type Item, type Pending } from '../lib/store'

const COLS = [1, 3, 5, 9]
const COLS_KEY = 'photo:cols'

function savedCols(): number {
  try {
    const n = Number(localStorage.getItem(COLS_KEY))
    return COLS.includes(n) ? n : 3
  } catch {
    return 3
  }
}

export interface GridOptions {
  onOpen: (item: Item) => void
  onPending?: (p: Pending) => void
  /** 選んでいるときに、選んだ数が変わったら */
  onSelect?: (keys: Set<string>) => void
}

export interface Grid {
  el: HTMLElement
  update: (items: Item[], pending?: Pending[]) => void
  setSelecting: (on: boolean) => void
  selected: () => Set<string>
  clearSelection: () => void
  scrollToEnd: () => void
}

const keyOf = (i: Item) => `${i.scope}/${i.id}`

export function grid(opts: GridOptions): Grid {
  const el = h('div', { class: 'grid', role: 'list' })
  let cols = savedCols()
  el.style.setProperty('--cols', String(cols))
  const cells = new Map<string, HTMLElement>()
  let selecting = false
  const picked = new Set<string>()
  const byKey = new Map<string, Item>()

  // 画面に近づいたら写真を取りに行く
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue
        const cell = en.target as HTMLElement
        io.unobserve(cell)
        const item = byKey.get(cell.dataset.key!)
        if (!item) continue
        const img = cell.querySelector('img')!
        void thumbUrl(item.photo).then(
          (url) => {
            img.src = url
            img.decode?.().then(() => cell.classList.add('ready'), () => cell.classList.add('ready'))
          },
          () => cell.classList.add('missing'),
        )
      }
    },
    { rootMargin: '600px 0px' },
  )

  function cellFor(item: Item): HTMLElement {
    const k = keyOf(item)
    let cell = cells.get(k)
    if (cell) return cell
    cell = button(
      { class: 'cell', role: 'listitem', 'data-key': k, 'aria-label': dateLabel(item.photo.taken) },
      h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' }),
      h('span', { class: 'check', 'aria-hidden': 'true' }, icon('check')),
      item.scope === 'lib' && item.photo.fav ? h('span', { class: 'fav', 'aria-hidden': 'true' }, icon('heart')) : null,
    )
    cell.addEventListener('click', () => {
      const it = byKey.get(k)
      if (!it) return
      if (selecting) {
        if (picked.has(k)) picked.delete(k)
        else picked.add(k)
        cell!.setAttribute('aria-pressed', String(picked.has(k)))
        opts.onSelect?.(new Set(picked))
      } else opts.onOpen(it)
    })
    cells.set(k, cell)
    io.observe(cell)
    return cell
  }

  function pendingCell(p: Pending): HTMLElement {
    const cell = button(
      { class: `cell pending ${p.status}`, 'aria-label': p.status === 'failed' ? '追加できなかった写真' : '追加している写真' },
      p.thumbUrl ? h('img', { alt: '', src: p.thumbUrl, decoding: 'async' }) : h('img', { alt: '' }),
      p.status === 'failed' ? h('span', { class: 'badge', 'aria-hidden': 'true' }, '!') : null,
    )
    if (p.thumbUrl) cell.classList.add('ready')
    cell.addEventListener('click', () => opts.onPending?.(p))
    return cell
  }

  function update(items: Item[], pending: Pending[] = []) {
    const keep = new Set<string>()
    byKey.clear()
    const nodes: HTMLElement[] = []
    for (const it of items) {
      const k = keyOf(it)
      byKey.set(k, it)
      keep.add(k)
      const c = cellFor(it)
      const hasFav = !!c.querySelector('.fav')
      const wantFav = it.scope === 'lib' && !!it.photo.fav
      if (hasFav !== wantFav) {
        if (wantFav) c.append(h('span', { class: 'fav', 'aria-hidden': 'true' }, icon('heart')))
        else c.querySelector('.fav')?.remove()
      }
      nodes.push(c)
    }
    for (const [k, c] of cells)
      if (!keep.has(k)) {
        io.unobserve(c)
        cells.delete(k)
        picked.delete(k)
      }
    for (const p of pending) nodes.push(pendingCell(p))
    // 並びが同じなら入れ直さない（入れ直すと、写真を描き直してちらつくことがある）
    const same = nodes.length === el.children.length && nodes.every((n, i) => el.children[i] === n)
    if (!same) el.replaceChildren(...nodes)
  }

  // つまんで列の数を変える（Safari の gesturestart / gesturechange）
  let startCols = cols
  el.addEventListener('gesturestart', (e) => {
    e.preventDefault()
    startCols = cols
  })
  el.addEventListener('gesturechange', (e) => {
    e.preventDefault()
    const scale = (e as unknown as { scale: number }).scale
    const i = COLS.indexOf(startCols)
    let next = startCols
    if (scale > 1.3 && i > 0) next = COLS[i - 1]!
    else if (scale < 0.75 && i < COLS.length - 1) next = COLS[i + 1]!
    if (next !== cols) setCols(next)
  })
  el.addEventListener('gestureend', (e) => e.preventDefault())

  function setCols(n: number) {
    const anchor = firstVisible()
    const top = anchor?.getBoundingClientRect().top ?? 0
    cols = n
    const apply = () => {
      el.style.setProperty('--cols', String(n))
      el.dataset.cols = String(n)
      if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - top)
    }
    const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
    if (d.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(apply)
    else apply()
    try {
      localStorage.setItem(COLS_KEY, String(n))
    } catch {
      /* 次に開いたときは3列 */
    }
  }

  function firstVisible(): HTMLElement | null {
    for (const c of el.children) {
      const r = (c as HTMLElement).getBoundingClientRect()
      if (r.bottom > 0) return c as HTMLElement
    }
    return null
  }

  el.dataset.cols = String(cols)
  return {
    el,
    update,
    setSelecting(on) {
      selecting = on
      el.classList.toggle('selecting', on)
      if (!on) {
        picked.clear()
        for (const c of cells.values()) c.removeAttribute('aria-pressed')
      } else for (const c of cells.values()) c.setAttribute('aria-pressed', 'false')
    },
    selected: () => new Set(picked),
    clearSelection() {
      picked.clear()
      for (const c of cells.values()) c.setAttribute('aria-pressed', 'false')
    },
    scrollToEnd() {
      window.scrollTo(0, document.documentElement.scrollHeight)
    },
  }
}

const fmt = new Intl.DateTimeFormat('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' })
export function dateLabel(sec: number): string {
  return fmt.format(new Date(sec * 1000))
}
