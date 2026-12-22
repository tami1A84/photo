// シート：写真を追加、新規共有アルバム、人を選ぶ、メンバー、共有アルバムに追加、自分の鍵（pattern.album、flow.share）。
// 鍵が要る操作は、押した処理の中で最初に prime() を呼ぶ（Safari の決まり。lib/unlock.ts）。

import { append, button, h, replaceChildren } from '../lib/dom'
import { displayName, npub, shortNpub } from '../lib/format'
import { icon } from '../lib/icons'
import { ACCEPT } from '../lib/image'
import { backupCurrent } from '../lib/keys'
import {
  acceptInvite,
  addFiles,
  addMembers,
  addToAlbum,
  albumItems,
  albumName,
  cancelWaiting,
  confirmSend,
  createAlbum,
  declineInvite,
  drop,
  isSending,
  leaveAlbum,
  libraryItems,
  loadContactNames,
  membersOf,
  prime,
  removeMember,
  renameAlbum,
  resolvePerson,
  retry,
  state,
  thumbUrl,
  visibleAlbums,
  waitingCount,
  type Album,
  type Item,
  type Pending,
} from '../lib/store'
import type { Invite } from '../lib/album'
import { avatar, copyNear, errorSheet, isUserCancel, nameOf, openSheet, type Sheet } from './common'

const FAIL = 'できませんでした。もう一度お試しください。'

/** 確認のシート。押した処理の中で onConfirm を呼ぶ（Face ID を出せるように）。もう一方は「やめる」。 */
export function confirmAction(message: string | null, action: string, onConfirm: () => void, destructive = false) {
  const s = openSheet({ label: action })
  if (message) s.body.append(h('p', { class: 'sheet-message' }, message))
  s.body.append(
    button({ class: destructive ? 'primary destructive' : 'primary', onclick: () => (s.close(), onConfirm()) }, action),
    button({ class: 'secondary', onclick: () => s.close() }, 'やめる'),
  )
}

/** 鍵が要る操作をまとめて：押した処理の中で prime() し、失敗は1文で。 */
export function act(task: () => Promise<unknown>, failText = `保存${FAIL}`): Promise<boolean> {
  prime()
  return task().then(
    () => true,
    (e) => {
      if (!isUserCancel(e)) errorSheet(failText)
      return false
    },
  )
}

// ── 写真を選ぶ ─────────────────────────

export function pickFiles(target: string) {
  const input = h('input', { type: 'file', accept: ACCEPT, multiple: true, hidden: true }) as HTMLInputElement
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name))
    input.remove()
    if (files.length) addFiles(files, target)
  })
  // 閉じられたとき（Safari 16.4 以降の cancel）
  input.addEventListener('cancel', () => input.remove())
  document.body.append(input)
  input.click()
}

let confirmOpen = false
/** 選んだ写真を送る前の確認。Face ID は「追加」を押したときに出る。 */
export function maybeConfirmSend() {
  const n = waitingCount()
  if (!n || confirmOpen || document.querySelector('dialog[open]')) return
  if (isSending() || state.pending.some((p) => p.status === 'preparing')) return
  confirmOpen = true
  const s = openSheet({ label: '写真を追加' })
  let sent = false
  s.body.append(
    h('p', { class: 'sheet-message center' }, `${n}枚の写真`),
    button(
      {
        class: 'primary',
        onclick: () => {
          sent = true
          s.close()
          void confirmSend()
        },
      },
      '追加',
    ),
    button({ class: 'secondary', onclick: () => s.close() }, 'やめる'),
  )
  void s.closed.then(() => {
    confirmOpen = false
    if (!sent) cancelWaiting()
  })
}

export function openPending(p: Pending) {
  if (p.status !== 'failed') return
  const s = openSheet({ label: '追加できなかった写真' })
  append(s.body, [
    h('p', { class: 'sheet-message', role: 'alert' }, p.error ?? `追加${FAIL}`),
    p.sealed
      ? button({ class: 'primary', onclick: () => (s.close(), void retry(p)) }, 'もう一度試す')
      : null,
    button({ class: 'secondary destructive', onclick: () => (s.close(), drop(p)) }, '取り消す'),
  ])
}

// ── 共有アルバムに写真を足す ─────────────────────

export function openAddPhotos(a: Album) {
  const s = openSheet({ title: '写真を追加' })
  s.body.append(
    button({ class: 'primary', onclick: () => (s.close(), pickFiles(a.pk)) }, 'この端末から選ぶ'),
    button(
      {
        class: 'secondary',
        disabled: !libraryItems().length,
        onclick: () => {
          s.close()
          libraryPicker('写真を追加', (items) => act(() => addToAlbum(a, items), `追加${FAIL}`))
        },
      },
      'ライブラリから選ぶ',
    ),
  )
}

/** ライブラリから選ぶシート。✓ を押すと onDone（押した処理の中で）。 */
export function libraryPicker(title: string, onDone: (items: Item[]) => void) {
  const picked = new Set<string>()
  const ok = button({ class: 'glass-button round', 'aria-label': '完了', disabled: true }, icon('check'))
  const head = h(
    'div',
    { class: 'sheet-head' },
    button({ class: 'glass-button round', 'aria-label': '閉じる', onclick: () => s.close() }, icon('close')),
    h('span', { class: 'title' }, title),
    ok,
  )
  const s = openSheet({ head, label: title, class: 'tall' })
  const items = libraryItems().slice().reverse()
  const grid = h('div', { class: 'grid picker', style: '--cols: 4' })
  for (const it of items) {
    const img = h('img', { alt: '', decoding: 'async' })
    const cell = button({ class: 'cell', 'aria-pressed': 'false', 'aria-label': '写真' }, img, h('span', { class: 'check', 'aria-hidden': 'true' }, icon('check')))
    void thumbUrl(it.photo).then((u) => ((img.src = u), cell.classList.add('ready')), () => {})
    cell.addEventListener('click', () => {
      if (picked.has(it.id)) picked.delete(it.id)
      else picked.add(it.id)
      cell.setAttribute('aria-pressed', String(picked.has(it.id)))
      ok.disabled = !picked.size
    })
    grid.append(cell)
  }
  grid.classList.add('selecting')
  ok.addEventListener('click', () => {
    const chosen = items.filter((i) => picked.has(i.id)).reverse()
    s.close()
    onDone(chosen)
  })
  s.body.append(grid)
}

/** 選んだ写真を、どの共有アルバムに入れるか。 */
export function openAlbumPicker(items: Item[], done: () => void) {
  const s = openSheet({ title: '共有アルバムに追加' })
  const list = h('div', { class: 'group' })
  for (const a of visibleAlbums())
    list.append(
      button(
        {
          class: 'row album-row',
          onclick: () => {
            s.close()
            void act(() => addToAlbum(a, items), `追加${FAIL}`).then((ok) => ok && done())
          },
        },
        cover(a, 'small'),
        h('span', { class: 'row-label' }, albumName(a)),
        icon('chevron'),
      ),
    )
  list.append(
    button({ class: 'row album-row', onclick: () => (s.close(), newAlbumSheet(items, done)) }, h('span', { class: 'cover small empty' }, icon('plus')), h('span', { class: 'row-label' }, '新規共有アルバム')),
  )
  s.body.append(list)
}

/** 表紙：いちばん新しい写真。なければ灰色の面に写真の線のアイコン。 */
export function cover(a: Album, size: 'small' | 'tile' = 'tile'): HTMLElement {
  const items = albumItems(a)
  const last = items[items.length - 1]
  const el = h('span', { class: `cover ${size}${last ? '' : ' empty'}` }, last ? h('img', { alt: '', decoding: 'async' }) : icon('photo'))
  if (last) void thumbUrl(last.photo).then((u) => ((el.querySelector('img') as HTMLImageElement).src = u), () => {})
  return el
}

// ── 新規共有アルバム ─────────────────────────

export function newAlbumSheet(initial: Item[] = [], done?: () => void) {
  let photos = initial.slice()
  let people: string[] = []
  const name = h('input', {
    class: 'field capsule',
    placeholder: '共有アルバム名',
    'aria-label': '共有アルバム名',
    maxlength: 80,
    enterkeyhint: 'done',
  }) as HTMLInputElement
  const ok = button({ class: 'glass-button round', 'aria-label': '作成', disabled: true }, icon('check'))
  const head = h(
    'div',
    { class: 'sheet-head' },
    button({ class: 'glass-button round', 'aria-label': '閉じる', onclick: () => s.close() }, icon('close')),
    h('span', { class: 'title' }, '新規共有アルバム'),
    ok,
  )
  const s = openSheet({ head, label: '新規共有アルバム', class: 'grouped tall' })
  const coverEl = h('div', { class: 'cover hero empty' }, icon('photo'))
  const peopleSub = h('span', { class: 'row-sub' })
  const error = h('p', { class: 'sheet-error', role: 'alert' })

  const sync = () => {
    ok.disabled = !name.value.trim()
    peopleSub.textContent = people.length ? people.map((p) => nameOf(p)).join('、') : '選択した人が参加できます'
    const first = photos[0]
    if (first) {
      coverEl.classList.remove('empty')
      const img = h('img', { alt: '', decoding: 'async' })
      replaceChildren(coverEl, img)
      void thumbUrl(first.photo).then((u) => (img.src = u), () => {})
    }
  }
  name.addEventListener('input', sync)

  const body = h(
    'div',
    { class: 'new-album' },
    coverEl,
    button(
      {
        class: 'pill',
        disabled: !libraryItems().length,
        onclick: () =>
          libraryPicker('写真を追加', (items) => {
            photos = items
            sync()
          }),
      },
      '写真を追加',
    ),
    name,
    button(
      { class: 'group-row', onclick: () => peoplePicker(people, (next) => ((people = next), sync())) },
      h('span', { class: 'row-text' }, h('span', { class: 'row-label' }, '共有オプション'), peopleSub),
      icon('chevron'),
    ),
    h('p', { class: 'footnote' }, '写真は暗号化され、招待した人だけが開けます。'),
    error,
  )

  ok.addEventListener('click', () => {
    const n = name.value.trim()
    if (!n) return
    error.textContent = ''
    ok.disabled = true
    prime()
    void (async () => {
      try {
        const { album, unreached } = await createAlbum(n, people)
        if (photos.length) await addToAlbum(album, photos)
        s.close()
        done?.()
        location.hash = `#/a/${album.pk}`
        if (unreached.length) errorSheet(`${unreached.map(nameOf).join('、')}さんに、参加の知らせを届けられませんでした。`)
      } catch (e) {
        ok.disabled = false
        if (!isUserCancel(e)) error.textContent = `作成${FAIL}`
      }
    })()
  })

  s.body.append(body)
  sync()
}

// ── 人を選ぶ ─────────────────────────

/** 連絡先から選ぶか、Nostr ID・アドレスを入れる。 */
export function peoplePicker(initial: string[], onDone: (people: string[]) => void, title = '共有オプション', action = '完了') {
  const chosen = new Set(initial)
  const doneButton = button({ class: 'text-button strong' }, action)
  const head = h(
    'div',
    { class: 'sheet-head editor-head' },
    button({ class: 'text-button', onclick: () => s.close() }, 'キャンセル'),
    h('span', { class: 'title' }, title),
    doneButton,
  )
  const s: Sheet = openSheet({ head, label: title, class: 'grouped tall' })
  const field = h('input', {
    class: 'field capsule',
    placeholder: '名前、Nostr ID、アドレス',
    'aria-label': '人を探す',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
  }) as HTMLInputElement
  const chips = h('div', { class: 'chips' })
  const list = h('div', { class: 'group people' })
  const note = h('p', { class: 'sheet-error', role: 'status' })

  const row = (pk: string) => {
    const on = chosen.has(pk)
    return button(
      {
        class: 'row person',
        'aria-pressed': String(on),
        onclick: () => {
          if (chosen.has(pk)) chosen.delete(pk)
          else chosen.add(pk)
          render()
        },
      },
      avatar(pk),
      h('span', { class: 'row-text' }, h('span', { class: 'row-label' }, nameOf(pk)), h('span', { class: 'row-sub mono' }, shortNpub(pk))),
      h('span', { class: `tick${on ? ' on' : ''}`, 'aria-hidden': 'true' }, on ? icon('check') : null),
    )
  }

  function render() {
    replaceChildren(
      chips,
      [...chosen].map((pk) =>
        button({ class: 'chip', 'aria-label': `${nameOf(pk)}を外す`, onclick: () => (chosen.delete(pk), render()) }, nameOf(pk), icon('close')),
      ),
    )
    const q = field.value.trim().toLowerCase()
    const contacts = state.contacts.filter((pk) => pk !== state.me)
    const match = (pk: string) => {
      if (!q) return true
      const p = state.names.get(pk)
      return [p?.display_name, p?.name, p?.nip05, npub(pk)].some((v) => v?.toLowerCase().includes(q))
    }
    const shown = contacts.filter(match).slice(0, 80)
    replaceChildren(list, shown.map(row))
    list.hidden = !shown.length
  }

  let timer = 0
  field.addEventListener('input', () => {
    note.textContent = ''
    render()
    clearTimeout(timer)
    const v = field.value.trim()
    if (!/^(npub1|nprofile1|[0-9a-f]{64}$)|@|\./i.test(v)) return
    timer = window.setTimeout(async () => {
      const pk = await resolvePerson(v)
      if (field.value.trim() !== v) return
      if (!pk) return void (note.textContent = '見つかりませんでした。')
      if (pk === state.me) return
      chosen.add(pk)
      field.value = ''
      render()
    }, 500)
  })

  doneButton.addEventListener('click', () => {
    s.close()
    onDone([...chosen])
  })

  s.body.append(field, note, chips, list)
  render()
  void loadContactNames().then(render)
  field.focus()
}

// ── メンバー ─────────────────────────

export function openMembers(a: Album) {
  const me = state.me!
  const owner = a.owner === me
  const s = openSheet({ title: albumName(a) || '共有アルバム', class: 'grouped' })
  const list = h('div', { class: 'group' })
  for (const pk of membersOf(a)) {
    const removable = owner && pk !== me
    list.append(
      h(
        'div',
        { class: 'row person' },
        avatar(pk),
        h(
          'span',
          { class: 'row-text' },
          h('span', { class: 'row-label' }, pk === me ? `${nameOf(pk)}（自分）` : nameOf(pk)),
          h('span', { class: 'row-sub' }, pk === a.owner ? '持ち主' : 'メンバー'),
        ),
        removable
          ? button(
              {
                class: 'text-button destructive',
                onclick: () =>
                  confirmAction(
                    'この人の写真は表示されなくなり、新しく追加することもできなくなります。アルバムの鍵は相手の手元に残ります。',
                    'アルバムから外す',
                    () => void act(() => removeMember(a, pk)),
                    true,
                  ),
              },
              '外す',
            )
          : null,
      ),
    )
  }
  s.body.append(list)

  if (owner) {
    const rename = h('input', { class: 'field capsule', value: albumName(a), 'aria-label': '共有アルバム名', maxlength: 80, enterkeyhint: 'done' }) as HTMLInputElement
    rename.addEventListener('change', () => {
      const v = rename.value.trim()
      if (v && v !== albumName(a)) void act(() => renameAlbum(a, v))
    })
    s.body.append(
      rename,
      button(
        {
          class: 'secondary',
          onclick: () => {
            s.close()
            peoplePicker(
              [],
              (people) =>
                void (async () => {
                  prime()
                  try {
                    const unreached = await addMembers(a, people)
                    if (unreached.length) errorSheet(`${unreached.map(nameOf).join('、')}さんに、参加の知らせを届けられませんでした。`)
                  } catch (e) {
                    if (!isUserCancel(e)) errorSheet(`保存${FAIL}`)
                  }
                })(),
              '人を追加',
              '追加',
            )
          },
        },
        '人を追加',
      ),
      button(
        {
          class: 'secondary destructive',
          onclick: () =>
            confirmAction(
              'メンバーの画面からも消えます。メンバーが追加した写真は、その人のサーバーに残ります。',
              '共有アルバムを削除',
              () => void act(() => leaveAlbum(a).then(() => ((location.hash = '#/c'), s.close())), `削除${FAIL}`),
              true,
            ),
        },
        '共有アルバムを削除',
      ),
    )
  } else {
    s.body.append(
      button(
        {
          class: 'secondary destructive',
          onclick: () =>
            confirmAction(null, 'アルバムから退出', () => void act(() => leaveAlbum(a).then(() => ((location.hash = '#/c'), s.close())), `退出${FAIL}`), true),
        },
        'アルバムから退出',
      ),
    )
  }
}

// ── 参加の知らせ ─────────────────────────

export function inviteRow(inv: Invite): HTMLElement {
  const by = displayName(inv.owner, state.names.get(inv.owner))
  return h(
    'div',
    { class: 'invite' },
    avatar(inv.owner),
    h('span', { class: 'row-text' }, h('span', { class: 'row-label' }, inv.name || '共有アルバム'), h('span', { class: 'row-sub' }, `${by}さんから`)),
    button({ class: 'pill', onclick: () => void act(() => acceptInvite(inv), `参加${FAIL}`) }, '参加'),
    button({ class: 'text-button', onclick: () => declineInvite(inv) }, '辞退'),
  )
}

// ── 自分（鍵の操作） ─────────────────────────

export function accountSheet(onSignOut: () => void) {
  const me = state.me
  if (!me) return
  const s = openSheet({ title: '自分', class: 'grouped' })
  const id = npub(me)
  const idRow = button(
    { class: 'copy-row', 'aria-label': 'Nostr IDをコピー' },
    avatar(me),
    h('span', { class: 'me' }, h('span', { class: 'me-name' }, nameOf(me)), h('span', { class: 'mono' }, shortNpub(me))),
    icon('copy'),
  )
  idRow.addEventListener('click', () => void copyNear(idRow, id))

  const backup = button({ class: 'secondary' }, 'バックアップを保存')
  backup.addEventListener('click', async () => {
    const info = backupCurrent()
    if (!info) return errorSheet(`保存${FAIL}`)
    const name = `photo-backup-${shortNpub(info.pubkey).replace('…', '-')}.json`
    const blob = new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' })
    const file = new File([blob], name, { type: 'application/json' })
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] })
      else {
        const url = URL.createObjectURL(blob)
        h('a', { href: url, download: name }).click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') errorSheet(`保存${FAIL}`)
    }
  })

  const servers = h(
    'div',
    { class: 'group' },
    ...state.servers.map((sv) => h('div', { class: 'row' }, h('span', { class: 'row-text' }, h('span', { class: 'row-label mono' }, new URL(sv).host), h('span', { class: 'row-sub' }, '写真のサーバー')))),
  )

  s.body.append(
    h('div', { class: 'group' }, idRow),
    servers,
    backup,
    button({ class: 'secondary', onclick: () => (s.close(), onSignOut()) }, 'サインアウト'),
  )
}
