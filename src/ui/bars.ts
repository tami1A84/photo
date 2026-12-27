// 上部の見出しと、下に浮かぶタブ（foundation.layout、pattern.library）。ガラスは浮いて押せるものだけ。

import { button, h } from '../lib/dom'
import { tip } from '../lib/desk'
import { icon } from '../lib/icons'

/** 大きな見出し（左）と、その下の小さな一行、右に丸いガラスのボタン。写真の上に重なる。 */
export function largeHeader(opts: {
  title: string
  sub?: string | null
  back?: { href: string; label: string }
  right?: (HTMLElement | null)[]
  overPhotos?: boolean
}) {
  return h(
    'header',
    // 戻るのある見出しは、上の段にボタン、下の段に名前と数（iOS の大きなタイトル。狭い画面で名前が折れないように）
    { class: `large-header${opts.overPhotos ? ' over-photos' : ''}${opts.back ? ' stacked' : ''}` },
    h('div', { class: 'veil', 'aria-hidden': 'true' }),
    opts.back
      ? h('a', { class: 'glass-button back', href: opts.back.href, 'aria-label': opts.back.label }, icon('back'))
      : null,
    h('div', { class: 'heading' }, h('h1', {}, opts.title), opts.sub ? h('p', { class: 'count' }, opts.sub) : null),
    h('div', { class: 'header-right' }, ...(opts.right ?? [])),
  )
}

export function glassButton(label: string, onclick: () => void, iconName?: string, extra = '') {
  return iconName
    ? button({ class: `glass-button round ${extra}`.trim(), 'aria-label': label, title: label, onclick }, icon(iconName))
    : button({ class: `glass-button capsule ${extra}`.trim(), onclick }, label)
}

/** 下に浮かぶ操作：左のカプセルに「ライブラリ」「コレクション」、右に丸い＋。 */
export function tabbar(current: 'lib' | 'collections', onAdd: () => void) {
  const tab = (key: 'lib' | 'collections', href: string, label: string, iconName: string) =>
    h(
      'a',
      { class: `tab${current === key ? ' on' : ''}`, href, 'aria-current': current === key ? 'page' : null },
      icon(iconName),
      h('span', {}, label),
    )
  return h(
    'nav',
    { class: 'tabbar', 'aria-label': '写真' },
    h('div', { class: 'glass-capsule tabs' }, tab('lib', '#/', 'ライブラリ', 'library'), tab('collections', '#/c', 'コレクション', 'collections')),
    button({ class: 'glass-button tab-add', 'aria-label': '写真を追加', title: tip('写真を追加', 'N'), onclick: onAdd }, icon('plus')),
  )
}

/** 選んでいるときの下の操作（共有・アルバムに追加・削除など）。 */
export function selectionBar(count: number, actions: { label: string; icon: string; onclick: () => void; destructive?: boolean; disabled?: boolean }[]) {
  return h(
    'nav',
    { class: 'tabbar selection', 'aria-label': '選んだ写真の操作' },
    h(
      'div',
      { class: 'glass-capsule actions' },
      ...actions.map((a) =>
        button(
          {
            class: `action${a.destructive ? ' destructive' : ''}`,
            'aria-label': a.label,
            title: a.label,
            disabled: a.disabled || !count,
            onclick: a.onclick,
          },
          icon(a.icon),
        ),
      ),
    ),
  )
}
