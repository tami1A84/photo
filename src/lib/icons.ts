// 線のアイコン（foundation.family）。24の枠、線の太さ1.75、端は丸、色は currentColor。SF Symbols は使わない。
// 戻る・閉じる・追加・検索・コピー・チェック・その他・› は家族で同じ形（カレンダーの src/lib/icons.ts と同じ）。

const PATHS: Record<string, string> = {
  back: 'M15 5 8 12l7 7',
  chevron: 'm9.5 6 6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  check: 'm5.5 12.5 4 4 9-9',
  close: 'M6 6l12 12M18 6 6 18',
  copy: 'M9 9h10v10H9V9ZM5 15V5h10',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.3 15.3 20 20',
  play: 'M8 5.5v13l10.5-6.5L8 5.5Z',
  pause: 'M9 6v12M15 6v12',
  sound: 'M4.5 9.5h3L12 5.5v13l-4.5-4h-3v-5ZM15.5 9.5a4 4 0 0 1 0 5M18 7a7.5 7.5 0 0 1 0 10',
  mute: 'M4.5 9.5h3L12 5.5v13l-4.5-4h-3v-5ZM16 10l4 4M20 10l-4 4',
  save: 'M12 4v11M8 11l4 4 4-4M5 19.5h14',
  share: 'M12 15V4M8 7.5 12 4l4 3.5M6 11v8.5h12V11',
  // 写真のアプリだけのもの
  down: 'm6 9.5 6 6 6-6',
  photo: 'M4.5 6.5h15v11h-15v-11ZM4.5 15l4.5-4.5 4 4 2.5-2.5 4 4M15.5 9.5h.01',
  library: 'M7.5 4.5h12v12h-12v-12ZM4.5 7.5v12h12M7.5 14l3.5-3.5 3 3 1.5-1.5 4 4',
  collections: 'M5 9.5h14v10H5v-10ZM6.5 6.5h11M8 3.5h8',
  heart: 'M12 19.5s-7-4.3-7-9.4A4 4 0 0 1 12 8a4 4 0 0 1 7 2.1c0 5.1-7 9.4-7 9.4Z',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7M10.5 10.5v6M13.5 10.5v6',
  restore: 'M5 12a7 7 0 1 0 2-4.9M5 4.5v3.5h3.5',
  person: 'M12 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM5.5 19.5a6.5 6.5 0 0 1 13 0',
  people: 'M9 11.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.7a3 3 0 0 1 0 5.6M17.5 13.8a5.5 5.5 0 0 1 3 5.2',
  album: 'M4.5 7.5h15v12h-15v-12ZM6.5 4.5h11M4.5 16l4-4 3.5 3.5 2-2 5.5 5.5',
  filter: 'M4.5 7h15M7.5 12h9M10.5 17h3',
  lock: 'M7 10.5h10v9H7v-9ZM9 10.5V8a3 3 0 0 1 6 0v2.5',
  key: 'M14.5 9.5a3.5 3.5 0 1 0-1 2.5L20 18.5V20h-2v-1.5h-1.5V17L13.5 12',
}

export function icon(name: keyof typeof PATHS | string, extraClass = ''): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', `icon ${extraClass}`.trim())
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS(NS, 'path')
  path.setAttribute('d', PATHS[name] ?? '')
  svg.append(path)
  return svg
}
