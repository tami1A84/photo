// メモリーを動画にして保存するシート（pattern.memory）。作るのは端末の中。「保存」で共有シートに渡す。

import { button, h, replaceChildren } from '../lib/dom'
import { blobOf } from '../lib/store'
import type { Memory } from '../lib/memories'
import { isUserCancel, openSheet, type Sheet } from './common'
import { keepAwake } from './awake'

export function saveVideoSheet(memory: Memory, music: boolean): Sheet {
  const s = openSheet({ title: '動画を保存' })
  const fill = h('span', { class: 'save-progress-fill' })
  const percent = h('p', { class: 'sheet-message center', role: 'status' }, '0%')
  replaceChildren(s.body, h('div', { class: 'save-progress', 'aria-hidden': 'true' }, fill), percent)

  const abort = new AbortController()
  const release = keepAwake()
  void s.closed.then(() => {
    abort.abort()
    release()
  })

  void (async () => {
    // 動画の部品は大きいので、使うときに読み込む
    const { makeMemoryVideo } = await import('../lib/video')
    const result = await makeMemoryVideo({
      items: memory.items,
      year: memory.year,
      portrait: window.innerHeight >= window.innerWidth,
      music,
      load: blobOf,
      signal: abort.signal,
      onProgress: (r) => {
        fill.style.setProperty('--p', String(r))
        percent.textContent = `${Math.round(r * 100)}%`
      },
    })
    release()
    if (abort.signal.aborted) return
    const notes = [
      result.skipped ? `${result.skipped}枚は読み込めず、動画に入っていません。` : null,
      result.silent ? 'この端末では、音楽なしの動画になります。' : null,
    ].filter((n): n is string => !!n)
    replaceChildren(
      s.body,
      ...notes.map((n) => h('p', { class: 'sheet-message' }, n)),
      button({ class: 'primary', onclick: () => void save(result.file).then((ok) => ok && s.close()) }, '保存'),
    )
  })().catch((e) => {
    release()
    if (abort.signal.aborted) return
    console.warn(e)
    replaceChildren(s.body, h('p', { class: 'sheet-message', role: 'alert' }, '動画を作れませんでした。もう一度お試しください。'))
  })
  return s
}

/** 共有シートの「ビデオを保存」で、iPhone の写真に入る。共有できない環境ではダウンロード。 */
async function save(file: File): Promise<boolean> {
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] })
    else {
      const url = URL.createObjectURL(file)
      h('a', { href: url, download: file.name }).click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
    return true
  } catch (e) {
    if (!isUserCancel(e)) console.warn(e)
    return false // もう一度「保存」を押せる
  }
}
