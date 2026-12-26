// 画面に共通する部品：シート、確認、エラー、メニュー、その場の「コピーしました」、アバター（共通部品、foundation.family）。
// シートは <dialog> と showModal()、メニューは popover。alert/confirm/prompt は使わない。

import { button, h, replaceChildren } from '../lib/dom'
import { icon } from '../lib/icons'
import { displayName, initial } from '../lib/format'
import { dropPicture, keepPicture } from '../lib/pictures'
import { isDesktop } from '../lib/desk'
import { mayLoadPicture, state } from '../lib/store'

export interface Sheet {
  dialog: HTMLDialogElement
  head: HTMLElement | null
  body: HTMLElement
  close: () => void
  closed: Promise<void>
}

export function openSheet(opts: { title?: string; label?: string; head?: HTMLElement; class?: string } = {}): Sheet {
  const body = h('div', { class: 'sheet-body' })
  const dialog = h('dialog', { class: `sheet ${opts.class ?? ''}`.trim(), 'aria-label': opts.label ?? opts.title ?? null })
  let resolveClosed!: () => void
  const closed = new Promise<void>((r) => (resolveClosed = r))
  const close = () => dialog.close()
  let head: HTMLElement | null = null
  if (opts.head) head = opts.head
  else if (opts.title)
    head = h(
      'div',
      { class: 'sheet-head' },
      h('span', { class: 'title' }, opts.title),
      button({ class: 'round quiet', 'aria-label': '閉じる', title: '閉じる', onclick: close }, icon('close')),
    )
  if (head) dialog.append(head)
  dialog.append(body)
  dialog.addEventListener('close', () => {
    dialog.remove()
    resolveClosed()
  })
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    const { clientX: x, clientY: y } = e
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) close()
  })
  // キーボードに合わせるのは src/lib/keyboard.ts（followKeyboard、main.ts で起動時に呼ぶ）
  document.body.append(dialog)
  dialog.showModal()
  return { dialog, head, body, close, closed }
}

/** 確認のシート（するか、しないか）。ボタンは操作の中身、もう一方は「やめる」。 */
export function confirmSheet(message: string | null, action: string, destructive = false): Promise<boolean> {
  const s = openSheet({ label: action })
  let ok = false
  if (message) s.body.append(h('p', { class: 'sheet-message' }, message))
  s.body.append(
    button({ class: destructive ? 'primary destructive' : 'primary', onclick: () => ((ok = true), s.close()) }, action),
    button({ class: 'secondary', onclick: () => s.close() }, 'やめる'),
  )
  return s.closed.then(() => ok)
}

/** エラーのときだけ出す1文のシート。 */
export function errorSheet(message: string) {
  const s = openSheet({ label: message })
  s.body.append(
    h('p', { class: 'sheet-message', role: 'alert' }, message),
    button({ class: 'secondary', onclick: () => s.close() }, 'OK'),
  )
}

/** コピーして、押した場所の近くに「コピーしました」。トーストは使わない。 */
export async function copyNear(anchor: HTMLElement, text: string) {
  const note = h('span', { class: 'copied', role: 'status' })
  anchor.querySelector('.copied')?.remove()
  anchor.append(note)
  try {
    await navigator.clipboard.writeText(text)
    note.textContent = 'コピーしました'
  } catch {
    note.textContent = 'コピーできませんでした。'
  }
  setTimeout(() => note.remove(), 1600)
}

/** アバター：写真は自分と連絡先の人だけ読み込む。ほかは灰色の円に頭文字（foundation.family、メッセージと同じ）。 */
export function avatar(pubkey: string): HTMLElement {
  const p = pubkey === state.me ? state.profile : state.names.get(pubkey)
  const el = h('span', { class: 'avatar', 'aria-hidden': 'true' })
  const fallback = () => replaceChildren(el, initial(displayName(pubkey, p)).toUpperCase())
  if (p?.picture && mayLoadPicture(pubkey)) {
    const url = p.picture
    const img = h('img', {
      src: url,
      alt: '',
      loading: pubkey === state.me ? 'eager' : 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    })
    // 表示できた写真（自分と連絡先の人だけ）は端末に残し、次はすぐ出す
    img.addEventListener('load', () => void keepPicture(url), { once: true })
    img.addEventListener(
      'error',
      () => {
        void dropPicture(url)
        fallback()
      },
      { once: true },
    )
    replaceChildren(el, img)
  } else fallback()
  return el
}

export function nameOf(pubkey: string): string {
  return displayName(pubkey, state.names.get(pubkey) ?? (pubkey === state.me ? state.profile : null))
}

export function isUserCancel(e: unknown): boolean {
  const name = (e as { name?: string })?.name
  return name === 'NotAllowedError' || name === 'AbortError'
}

/** 画面の切り替え。View Transitions があれば使う（foundation.motion）。 */
export function transition(update: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (d.startViewTransition && !reduce) d.startViewTransition(update)
  else update()
}

const HOME_NOTICE_KEY = 'photo:home-notice-dismissed'

/** Safari のタブで開いているときだけ、ホーム画面への追加を一度だけ案内する（foundation.family）。 */
export function homeScreenNotice(): HTMLElement | null {
  if (isDesktop()) return null // Safari の共有メニューの案内なので、パソコンでは出さない
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (standalone || !window.matchMedia('(display-mode: browser)').matches) return null
  try {
    if (localStorage.getItem(HOME_NOTICE_KEY)) return null
  } catch {
    /* 保存できない環境では、案内を出すだけ */
  }
  const notice = h(
    'aside',
    { class: 'home-notice', role: 'note' },
    h('p', {}, 'Safariの共有メニューから「ホーム画面に追加」すると、データが消えにくくなります。'),
    button(
      {
        class: 'text-button',
        onclick: () => {
          try {
            localStorage.setItem(HOME_NOTICE_KEY, '1')
          } catch {
            /* 次に開いたときも案内が出るだけ */
          }
          notice.remove()
        },
      },
      '閉じる',
    ),
  )
  return notice
}
