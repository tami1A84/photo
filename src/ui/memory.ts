// メモリーを流す画面（pattern.memory）。地は黒。写真はゆっくり寄りながら、次の写真へ溶けて移る。
// 1回たたくと一時停止と再開、横に払うと前後、下に払うと閉じる。流しているあいだはバーを隠す。
// 画面が消えないように、流しているあいだだけ Screen Wake Lock を使う（ホーム画面の Web アプリは iOS 18.4 から）。
// 音楽はアプリで作った曲（写真が替わるたびに1音）。消すと覚える。動画にして保存できる（memory-save.ts）。

import { button, h, replaceChildren } from '../lib/dom'
import { icon } from '../lib/icons'
import { fullUrl, type Item } from '../lib/store'
import type { Memory } from '../lib/memories'
import { fadeOutMusic, pauseMusic, playMusic, ringPhoto, stopMusic, unlockAudio } from '../lib/soundtrack'
import { keepAwake } from './awake'
import { saveVideoSheet } from './memory-save'
import type { Sheet } from './common'

/** 1枚を見せる時間（tokens.css の --dur-slide と同じ）。 */
export const SLIDE_MS = 4000
/** 溶けて移る時間（tokens.css の --dur-crossfade と同じ）。 */
export const FADE_MS = 800
/** 開いてすぐは、閉じ方がわかるようにバーを出しておく。 */
const INTRO_MS = 2500

const SOUND_KEY = 'photo:memory-sound'
function savedSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

const day = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric' })

export function memoryScreen(memory: Memory, backHref: string, actions: { share: (item: Item) => void }) {
  const items = memory.items
  let index = 0
  let playing = true
  let ended = false
  let seq = 0
  let timer = 0
  let introTimer = 0
  let remaining = SLIDE_MS
  let startedAt = 0
  let destroyed = false
  let ready = false // いまの写真が出ている
  let soundOn = savedSound()
  let sheet: Sheet | null = null
  let release: (() => void) | null = null

  const stage = h('div', { class: 'm-stage' })
  const bar = h('span', { class: 'm-progress-fill' })
  const progress = h('div', { class: 'm-progress', 'aria-hidden': 'true' }, bar)
  const date = h('span', { class: 'v-date' })
  const card = h(
    'div',
    { class: 'm-card' },
    h('h1', {}, `${memory.year}年`),
    h('p', {}, '一年の振り返り'),
  )
  const top = h(
    'header',
    { class: 'm-top' },
    progress,
    h(
      'div',
      { class: 'm-head' },
      h('a', { class: 'glass-button round dark', href: backHref, 'aria-label': '閉じる' }, icon('close')),
      date,
      h('span'),
    ),
  )
  const playBtn = button({
    class: 'v-action',
    onclick: () => {
      unlockAudio()
      if (ended) replay()
      else setPlaying(!playing)
    },
  })
  const soundBtn = button({
    class: 'v-action',
    'aria-label': '音楽',
    onclick: () => {
      soundOn = !soundOn
      try {
        localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off')
      } catch {
        /* 次に開いたときは、また鳴る */
      }
      unlockAudio()
      sync()
    },
  })
  const saveBtn = button(
    {
      class: 'v-action',
      'aria-label': '動画を保存',
      onclick: () => {
        setPlaying(false)
        sheet = saveVideoSheet(memory, soundOn)
      },
    },
    icon('save'),
  )
  const bottom = h(
    'nav',
    { class: 'v-bottom' },
    h(
      'div',
      { class: 'glass-capsule dark v-actions' },
      button(
        {
          class: 'v-action',
          'aria-label': '共有',
          onclick: () => {
            setPlaying(false)
            actions.share(items[index]!)
          },
        },
        icon('share'),
      ),
      playBtn,
      soundBtn,
      saveBtn,
    ),
  )
  const root = h('div', { class: 'memory', role: 'dialog', 'aria-label': `${memory.year}年のメモリー` }, stage, card, top, bottom)

  function sync() {
    const item = items[index]!
    date.textContent = day.format(new Date(item.photo.taken * 1000))
    bar.style.setProperty('--p', String((index + 1) / items.length))
    card.classList.toggle('gone', index > 0)
    const label = ended ? 'もう一度' : playing ? '一時停止' : '再生'
    playBtn.setAttribute('aria-label', label)
    replaceChildren(playBtn, icon(ended ? 'restore' : playing ? 'pause' : 'play'))
    root.classList.toggle('paused', !playing)
    soundBtn.setAttribute('aria-pressed', String(soundOn))
    replaceChildren(soundBtn, icon(soundOn ? 'sound' : 'mute'))
    music()
  }

  function music() {
    if (destroyed) return
    if (!soundOn) pauseMusic()
    else if (ended) fadeOutMusic()
    else if (playing) playMusic()
    else pauseMusic()
  }

  // ── 時間 ──
  function arm() {
    clearTimeout(timer)
    if (!playing || !ready) return
    startedAt = Date.now()
    timer = window.setTimeout(next, remaining)
  }

  function next() {
    if (index < items.length - 1) void show(index + 1, 1)
    else finish()
  }

  function finish() {
    ended = true
    setPlaying(false)
    root.classList.remove('bare')
  }

  function replay() {
    ended = false
    playing = true
    stopMusic() // 曲も頭から
    root.classList.add('bare')
    void show(0, 1)
    wake()
  }

  function setPlaying(on: boolean) {
    if (on === playing) return sync()
    playing = on
    clearTimeout(introTimer)
    if (on) {
      ended = false
      root.classList.add('bare')
      arm()
      wake()
    } else {
      clearTimeout(timer)
      if (ready) remaining = Math.max(500, remaining - (Date.now() - startedAt))
      root.classList.remove('bare')
      unlockScreen()
    }
    sync()
  }

  // ── 写真 ──
  const load = (img: HTMLImageElement, src: string) =>
    new Promise<void>((resolve, reject) => {
      img.addEventListener('load', () => resolve(), { once: true })
      img.addEventListener('error', () => reject(new Error('image')), { once: true })
      img.src = src
    })

  async function show(k: number, step: 1 | -1) {
    const mine = ++seq
    clearTimeout(timer)
    ready = false
    index = k
    remaining = SLIDE_MS
    sync()
    const item = items[k]!
    const img = h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' })
    try {
      await load(img, await fullUrl(item.photo))
    } catch {
      if (mine !== seq) return
      // 開けない写真は飛ばす（端では止まる）
      const n = k + step
      if (n >= 0 && n < items.length) return void show(n, step)
      ready = true
      return playing ? finish() : undefined
    }
    if (mine !== seq) return
    // 画面と同じ向きの写真は画面いっぱいに、違う向きは全体を見せる
    const tall = img.naturalHeight > img.naturalWidth
    const frame = h('div', { class: `m-frame${tall === window.innerHeight > window.innerWidth ? ' fill' : ''}${k % 2 ? ' alt' : ''}` }, img)
    const old = [...stage.children]
    stage.append(frame)
    setTimeout(() => old.forEach((el) => el.remove()), FADE_MS)
    ready = true
    if (soundOn && playing) ringPhoto(k, k === items.length - 1)
    arm()
    // 次の写真を先に用意する
    const after = items[k + 1]
    if (after)
      void fullUrl(after.photo).then((u) => {
        const pre = new Image()
        pre.referrerPolicy = 'no-referrer'
        pre.src = u
      }, () => {})
  }

  function go(step: 1 | -1) {
    const n = index + step
    if (n < 0 || n >= items.length) return
    if (ended) ended = false
    void show(n, step)
  }

  // ── 画面を消さない ──
  function wake() {
    release?.()
    release = keepAwake()
  }
  function unlockScreen() {
    release?.()
    release = null
  }

  // ── 操作 ──
  let startX = 0
  let startY = 0
  let moved = false
  let pinch = false // 2本の指（拡大）は、払いにしない
  stage.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) return void (pinch = true)
      pinch = false
      startX = e.touches[0]!.clientX
      startY = e.touches[0]!.clientY
      moved = false
    },
    { passive: true },
  )
  stage.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0]!
    const dx = t.clientX - startX
    const dy = t.clientY - startY
    moved = pinch || Math.abs(dx) > 10 || Math.abs(dy) > 10
    if (pinch) return
    if (dy > 120 && Math.abs(dx) < dy / 2) location.hash = backHref
    else if (Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) / 2) go(dx < 0 ? 1 : -1)
  })
  stage.addEventListener('click', () => {
    if (moved) return void (moved = false)
    unlockAudio()
    if (ended) root.classList.toggle('bare')
    else setPlaying(!playing)
  })

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return
    if (e.key === 'ArrowRight') go(1)
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'Escape') location.hash = backHref
    else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      if (ended) replay()
      else setPlaying(!playing)
    }
  }
  const onHide = () => {
    if (document.visibilityState === 'hidden') setPlaying(false)
  }
  document.addEventListener('keydown', onKey)
  document.addEventListener('visibilitychange', onHide)

  introTimer = window.setTimeout(() => playing && root.classList.add('bare'), INTRO_MS)
  wake()
  void show(0, 1)

  return {
    el: root,
    destroy() {
      destroyed = true
      seq++
      clearTimeout(timer)
      clearTimeout(introTimer)
      unlockScreen()
      stopMusic()
      sheet?.close()
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('visibilitychange', onHide)
    },
  }
}
