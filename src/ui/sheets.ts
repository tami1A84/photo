// シート：写真を追加、新規共有アルバム、人を選ぶ、メンバー、共有アルバムに追加、自分の鍵（pattern.album、flow.share）。
// 鍵が要る操作は、押した処理の中で最初に prime() を呼ぶ（Safari の決まり。lib/unlock.ts）。

import { append, button, h, replaceChildren, saveFile } from '../lib/dom'
import { displayName, npub, shortNpub } from '../lib/format'
import { icon } from '../lib/icons'
import { ACCEPT } from '../lib/image'
import { backupCurrent } from '../lib/keys'
import {
  acceptInvite,
  addMembers,
  addPhotos,
  albumItems,
  albumName,
  cancelWaiting,
  confirmSend,
  createAlbum,
  declineInvite,
  drop,
  isSending,
  leaveAlbum,
  libraryView,
  loadContactNames,
  isBlocked,
  membersOf,
  prime,
  removeMember,
  renameAlbum,
  resolvePerson,
  retry,
  state,
  subscribe,
  thumbUrl,
  visibleAlbums,
  waitingCount,
  type Album,
  type Invite,
  type Item,
  type Pending,
} from '../lib/store'
import { isInvitationAlbum } from '../lib/albums'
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
    if (files.length) addPhotos(files, target)
  })
  // 閉じられたとき（Safari 16.4 以降の cancel）
  input.addEventListener('cancel', () => input.remove())
  document.body.append(input)
  input.click()
}

let confirmOpen = false
/** 選んだ写真を送る前の確認。公開されることを伝え、「追加」を押すまで何も送らない。Face ID も、そのときに出る。 */
export function maybeConfirmSend() {
  const n = waitingCount()
  if (!n || confirmOpen || document.querySelector('dialog[open]')) return
  if (isSending() || state.pending.some((p) => p.status === 'preparing')) return
  confirmOpen = true
  const s = openSheet({ label: '写真を追加' })
  let sent = false
  s.body.append(
    h('p', { class: 'sheet-message center' }, `${n}枚の写真`),
    h('p', { class: 'footnote' }, '写真は公開されます。'),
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
    p.ready
      ? button({ class: 'primary', onclick: () => (s.close(), void retry(p)) }, 'もう一度試す')
      : null,
    button({ class: 'secondary destructive', onclick: () => (s.close(), drop(p)) }, '取り消す'),
  ])
}

// ── 共有アルバムに写真を足す ─────────────────────

export function openAddPhotos(a: Album) {
  const s = openSheet({ title: '写真を追加' })
  s.body.append(
    button({ class: 'primary', onclick: () => (s.close(), pickFiles(a.id)) }, 'この端末から選ぶ'),
    button(
      {
        // ライブラリはリレーからあとで届くので、空でも押せる（選ぶシートが、届いた写真を並べる）
        class: 'secondary',
        onclick: () => {
          s.close()
          libraryPicker('写真を追加', (items) => addPhotos(items, a.id))
        },
      },
      'ライブラリから選ぶ',
    ),
  )
}

/**
 * ライブラリから選ぶシート。✓ を押すと onDone（押した処理の中で）。initial は、前に選んだ写真（選んだまま開く）。
 * 公開の写真はリレーから届くので、開いているあいだに届いた写真も並べる。
 * 写真はシートの中で見えそうになったときに読む（loading="lazy" は、スクロールするシートの中で Safari が読まないことがある）。
 */
export function libraryPicker(title: string, onDone: (items: Item[]) => void, initial: Item[] = []) {
  const keyOf = (i: Item) => `${i.scope}/${i.id}`
  const picked = new Set(initial.map(keyOf))
  const ok = button({ class: 'glass-button round', 'aria-label': '完了', disabled: !picked.size }, icon('check'))
  const head = h(
    'div',
    { class: 'sheet-head' },
    button({ class: 'glass-button round', 'aria-label': '閉じる', onclick: () => s.close() }, icon('close')),
    h('span', { class: 'title' }, title),
    ok,
  )
  const s = openSheet({ head, label: title, class: 'tall' })
  const grid = h('div', { class: 'grid picker selecting', style: '--cols: 4', role: 'list' })
  const empty = h('p', { class: 'footnote center' }, 'ライブラリに写真がありません。')
  const cells = new Map<string, HTMLElement>()
  const byKey = new Map<string, Item>()
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue
        const cell = en.target as HTMLElement
        io.unobserve(cell)
        const it = byKey.get(cell.dataset.key!)
        if (!it) continue
        const img = cell.querySelector('img')!
        void thumbUrl(it.photo).then(
          (u) => {
            img.src = u
            img.decode?.().then(() => cell.classList.add('ready'), () => cell.classList.add('ready'))
          },
          () => cell.classList.add('missing'),
        )
      }
    },
    { root: s.dialog, rootMargin: '400px 0px' },
  )

  function cellFor(it: Item): HTMLElement {
    const k = keyOf(it)
    let cell = cells.get(k)
    if (cell) return cell
    cell = button(
      { class: 'cell', role: 'listitem', 'data-key': k, 'aria-pressed': String(picked.has(k)), 'aria-label': '写真' },
      h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' }),
      h('span', { class: 'check', 'aria-hidden': 'true' }, icon('check')),
    )
    cell.addEventListener('click', () => {
      if (picked.has(k)) picked.delete(k)
      else picked.add(k)
      cell!.setAttribute('aria-pressed', String(picked.has(k)))
      ok.disabled = !picked.size
    })
    cells.set(k, cell)
    io.observe(cell)
    return cell
  }

  // 新しい写真が上
  const items = () => libraryView().reverse()
  function render() {
    const list = items()
    byKey.clear()
    for (const it of list) byKey.set(keyOf(it), it)
    const nodes = list.map(cellFor)
    const same = nodes.length === grid.children.length && nodes.every((n, i) => grid.children[i] === n)
    if (!same) grid.replaceChildren(...nodes)
    empty.hidden = list.length > 0
  }
  render()
  const off = subscribe(render)
  void s.closed.then(() => {
    off()
    io.disconnect()
  })

  ok.addEventListener('click', () => {
    // 選んだ順ではなく、ライブラリの順（古いものから）
    const chosen = items()
      .filter((i) => picked.has(keyOf(i)))
      .reverse()
    s.close()
    onDone(chosen)
  })
  s.body.append(grid, empty)
}

/** 選んだ写真を、どの共有アルバムに入れるか。 */
export function openAlbumPicker(items: Item[], done: () => void) {
  const s = openSheet({ title: '共有アルバムに追加' })
  const list = h('div', { class: 'group' })
  for (const a of visibleAlbums().filter((x) => x.coord))
    list.append(
      button(
        {
          class: 'row album-row',
          onclick: () => {
            s.close()
            done()
            addPhotos(items, a.id)
            location.hash = `#/a/${a.id}`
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
  const el = h('span', { class: `cover ${size}${last ? '' : ' empty'}` }, last ? h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' }) : icon('photo'))
  if (last) void thumbUrl(last.photo).then((u) => ((el.querySelector('img') as HTMLImageElement).src = u), () => {})
  return el
}

// ── 新規共有アルバム ─────────────────────────

export function newAlbumSheet(initial: Item[] = [], done?: () => void) {
  let photos = initial.slice()
  let people: string[] = []
  let saving = false
  // 開いたらすぐ名前を打てるように（押した処理の中で開くので、iPhone でもキーボードが出る）
  const name = h('input', {
    class: 'field capsule',
    placeholder: '共有アルバム名',
    'aria-label': '共有アルバム名',
    maxlength: 80,
    autocomplete: 'off',
    enterkeyhint: 'done',
    autofocus: true,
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
  const coverEl = h('div', { class: 'cover hero empty' })
  const photosLabel = h('span')
  const pickPhotos = button({ class: 'pill' }, photosLabel)
  const peopleSub = h('span', { class: 'row-sub' })
  const peopleRow = button(
    { class: 'group-row' },
    h('span', { class: 'row-text' }, h('span', { class: 'row-label' }, '共有オプション'), peopleSub),
    icon('chevron'),
  )
  const error = h('p', { class: 'sheet-error', role: 'alert' })

  let coverOf: string | null = null
  const sync = () => {
    ok.disabled = saving || !name.value.trim()
    for (const el of [name, pickPhotos, peopleRow]) el.toggleAttribute('disabled', saving)
    ok.classList.toggle('busy', saving)
    ok.setAttribute('aria-label', saving ? '作成しています' : '作成')
    photosLabel.textContent = photos.length ? `${photos.length}枚の写真` : '写真を追加'
    peopleSub.textContent = people.length ? people.map((p) => nameOf(p)).join('、') : '選択した人が参加できます'
    // 表紙は、選んだ写真の1枚目。選び直したら替え、なくなったら空に戻す
    const first = photos[0]
    const key = first ? `${first.scope}/${first.id}` : ''
    if (key === coverOf) return
    coverOf = key
    coverEl.classList.toggle('empty', !first)
    if (!first) return void replaceChildren(coverEl, icon('photo'))
    const img = h('img', { alt: '', decoding: 'async', referrerpolicy: 'no-referrer' })
    replaceChildren(coverEl, img)
    void thumbUrl(first.photo).then((u) => (img.src = u), () => {})
  }
  name.addEventListener('input', () => ((error.textContent = ''), sync()))
  // 「完了」でキーボードを閉じる（写真と人を選べるように）
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault()
      name.blur()
    }
  })
  pickPhotos.addEventListener('click', () =>
    libraryPicker(
      '写真を追加',
      (items) => {
        photos = items
        sync()
      },
      photos,
    ),
  )
  peopleRow.addEventListener('click', () => peoplePicker(people, (next) => ((people = next), sync())))

  s.body.append(
    h(
      'div',
      { class: 'new-album' },
      coverEl,
      pickPhotos,
      name,
      peopleRow,
      h('p', { class: 'footnote' }, 'アルバムと写真は公開されます。'),
      error,
    ),
  )

  ok.addEventListener('click', () => {
    const n = name.value.trim()
    if (!n || saving) return
    error.textContent = ''
    name.blur()
    saving = true
    sync()
    prime()
    void (async () => {
      try {
        const album = await createAlbum(n, people)
        s.close()
        done?.()
        location.hash = `#/a/${album.id}`
        // 作成を押したので、選んだ写真は確認を出さずに送る（この画面に「公開されます」と出している）
        if (photos.length) addPhotos(photos, album.id, true)
      } catch (e) {
        saving = false
        sync()
        if (!isUserCancel(e)) error.textContent = `作成${FAIL}`
      }
    })()
  })

  sync()
  // showModal は先頭のボタンに焦点を置くので、名前の欄へ移す
  name.focus()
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
    const contacts = state.contacts.filter((pk) => pk !== state.me && !isBlocked(pk))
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
  // 招待状のアルバムの人は「招待状」で変える。前の暗号化したアルバムは、もう変えない
  const editable = !!a.coord && !isInvitationAlbum({ coord: a.coord })
  const owner = a.owner === me
  const s = openSheet({ title: albumName(a) || '共有アルバム', class: 'grouped' })
  const list = h('div', { class: 'group' })
  // 持ち主には、外せるように全員を出す
  for (const pk of membersOf(a).filter((p) => owner || !isBlocked(p))) {
    const removable = editable && owner && pk !== me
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
                    'この人の写真は、アルバムに出なくなります。公開された写真は、相手のサーバーに残ります。',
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
  if (a.coord && !editable) return

  if (owner && editable) {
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
              (people) => void act(() => addMembers(a, people)),
              '人を追加',
              '追加',
            )
          },
        },
        '人を追加',
      ),
    )
  }
  if (owner) {
    s.body.append(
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
  backup.addEventListener('click', () => {
    const info = backupCurrent()
    if (!info) return errorSheet(`保存${FAIL}`)
    const name = `photo-backup-${shortNpub(info.pubkey).replace('…', '-')}.json`
    const blob = new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' })
    const file = new File([blob], name, { type: 'application/json' })
    try {
      saveFile(file)
    } catch {
      errorSheet(`保存${FAIL}`)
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
    // 隠した入り口から入っているときは、この端末に鍵がない
    ...(backupCurrent() ? [backup] : []),
    button({ class: 'secondary', onclick: () => (s.close(), onSignOut()) }, 'サインアウト'),
  )
}
