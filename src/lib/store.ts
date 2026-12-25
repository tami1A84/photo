// 状態と、読み書き。端末の保存は表示を速くするためだけ（platform.safari）。
// 書き込みは、人が押したときだけ（flow.upload、flow.share、flow.delete）。

import type { Event, EventTemplate } from 'nostr-tools'
import { nip19 } from 'nostr-tools'
import { verifyEvent } from 'nostr-tools/pure'
import { queryProfile } from 'nostr-tools/nip05'
import { BLOCKS_KIND, BlockBook } from './blocks'
import { openOwn, sign as signNow } from './keys'
import { db, dropDb, openDb } from './db'
import { forgetPictures } from './pictures'
import { forgetSnapshot, loadSnapshot, saveSnapshot } from './snapshot'
import { AGGREGATORS, FALLBACK, publish, query, queryAll } from './relays'
import { contactsOf, inboxOf, newestOf, profileOf, relayList, type Profile } from './nostr'
import { ensureKey, isWarm, markWarm, selfDecrypt, selfEncrypt, onNextTouch, unlock } from './unlock'
import { open, seal, randomId, type Sealed } from './crypto'
import { prepare, type Prepared } from './image'
import {
  authTemplate,
  authorization,
  deleteBlob,
  fetchBlob,
  serversOf,
  serversOrDefault,
  upload,
  uploadErrorText,
  SERVER_LIST_KIND,
} from './blossom'
import {
  checkEvent,
  coordOf,
  deletionTemplate,
  dTag,
  isDeleted,
  KIND_APP,
  newer,
  parseD,
  parseAlbumDef,
  parseAlbumKey,
  parsePhoto,
  recordTemplate,
  tombstoneTemplate,
  type AlbumDef,
  type BlobRef,
  type Photo,
  type RecordType,
} from './records'
import {
  albumKeys,
  isUserCancel,
  newAlbum,
  openForAlbum,
  sealForAlbum,
  unwrapInvite,
  wrapInvite,
  KIND_WRAP,
  type AlbumKeys,
  type Invite,
} from './album'
import { keys } from './keys'
import { deletedNotes, parsePosted, photosOfPost, KIND_DELETE, KIND_NOTE, KIND_PICTURE, type PostedPhoto } from './posted'

// ── 形 ─────────────────────────────

export interface LibItem {
  scope: 'lib'
  id: string
  coord: string
  author: string
  photo: Photo
  at: number
}

export interface SharedItem {
  scope: string // アルバムの公開鍵
  id: string
  coord: string
  author: string
  photo: Photo
  at: number
}

/** Nostr に投稿した写真。ライブラリに並べるだけ（お気に入り・削除・アルバムには入れない）。 */
export interface PostedItem {
  scope: 'posted'
  id: string
  /** 投稿の id */
  coord: string
  author: string
  photo: Photo
  at: number
}

export type Item = LibItem | SharedItem | PostedItem

export const isPosted = (i: Item): i is PostedItem => i.scope === 'posted'

export interface Album {
  pk: string
  keys: AlbumKeys
  owner: string
  def: AlbumDef | null
  /** アルバムの定義を読みに行ったか */
  checked: boolean
  items: Map<string, SharedItem>
}

export type PendingStatus = 'preparing' | 'waiting' | 'sending' | 'failed'

export interface Pending {
  tmp: string
  target: string // 'lib' かアルバムの公開鍵
  status: PendingStatus
  error?: string
  thumbUrl?: string
  w: number
  h: number
  taken: number
  /** 描き直して暗号化したもの */
  sealed?: { full: Sealed; thumb: Sealed; prepared: Prepared }
  /** 署名済み（やり直すときに使う） */
  signed?: { record: Event; authFull: string; authThumb: string; plain: string }
}

export interface Relays {
  read: string[]
  write: string[]
  inbox: string[]
}

export interface State {
  me: string | null
  profile: Profile | null
  names: Map<string, Profile>
  contacts: string[]
  relays: Relays
  servers: string[]
  lib: Map<string, LibItem>
  /** Nostr に投稿した写真 */
  posted: Map<string, PostedItem>
  albums: Map<string, Album>
  invites: Map<string, Invite>
  pending: Pending[]
  /** 新しい記録を開くのに、Face ID が要る */
  locked: boolean
  loaded: boolean
}

export const state: State = {
  me: null,
  profile: null,
  names: new Map(),
  contacts: [],
  relays: { read: [], write: [], inbox: [] },
  servers: [],
  lib: new Map(),
  posted: new Map(),
  albums: new Map(),
  invites: new Map(),
  pending: [],
  locked: false,
  loaded: false,
}

const listeners = new Set<() => void>()
export function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
let queued = false
function emit() {
  if (queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    for (const fn of listeners) fn()
  })
}

const uniq = <T,>(xs: T[]) => [...new Set(xs)]
const now = () => Math.floor(Date.now() / 1000)

/** 署名（Face ID の確認が進んでいれば、その終わりを待つ。WebAuthn は一度に一つしか開けない）。 */
async function sign(template: EventTemplate): Promise<Event> {
  await ensureKey()
  const ev = await signNow(template)
  markWarm()
  return ev
}

// ── ブロックした人（@twig のアプリで共通の一覧。読むだけ） ──────────
// 開くのは work() の中で、ほかの記録と同じ Face ID で済ませる
const blocks = new BlockBook('photo', (payload) => openOwn(payload), emit, false)
export const isBlocked = (pubkey: string) => blocks.has(pubkey)
/** 一覧のために鍵を求めた回数。閉じられたら、一覧が変わるか、次に開くまで求めない */
let blockAsks = 0
const wantsBlocks = () => blocks.locked && blockAsks < 2

/** 他の人の関係リスト（読みに行く先、送り先）。 */
const peopleRelays = new Map<string, Relays>()

export const readRelays = () => uniq([...state.relays.read, ...state.relays.write, FALLBACK]).slice(0, 12)
export const writeRelays = () => uniq([...state.relays.write, FALLBACK]).slice(0, 10)

// ── 受け取った記録 ─────────────────────────
interface Cached {
  event: Event
  /** 復号した中身（消した記録は空） */
  plain: string
}
const latest = new Map<string, Event>()
const declinedKey = (pk: string) => `photo:declined:${pk}`
let declined = new Set<string>()

function loadDeclined(pk: string) {
  try {
    declined = new Set(JSON.parse(localStorage.getItem(declinedKey(pk)) ?? '[]'))
  } catch {
    declined = new Set()
  }
}
function saveDeclined() {
  if (!state.me) return
  try {
    localStorage.setItem(declinedKey(state.me), JSON.stringify([...declined]))
  } catch {
    /* 保存できなくても、この起動のあいだは隠れる */
  }
}

/** 復号した中身をあてはめる。古い版なら何もしない。 */
function apply(e: Event, r: RecordType, plain: string, persist = true): boolean {
  const coord = coordOf(e.pubkey, dTag(r))
  const cur = latest.get(coord)
  if (cur && cur.id !== e.id && !newer(e, cur)) return false
  latest.set(coord, e)
  if (persist) void db.put('records', coord, { event: e, plain } satisfies Cached)
  const gone = isDeleted(e)
  if (r.type === 'lib') {
    if (e.pubkey !== state.me) return false
    const photo = gone ? null : parsePhoto(plain)
    if (photo) state.lib.set(r.id, { scope: 'lib', id: r.id, coord, author: e.pubkey, photo, at: e.created_at })
    else state.lib.delete(r.id)
  } else if (r.type === 'key') {
    if (e.pubkey !== state.me) return false
    const k = gone ? null : parseAlbumKey(plain)
    if (!k) {
      state.albums.delete(r.album)
    } else {
      const keys = albumKeys(k.sk)
      if (keys.pk !== r.album) return false
      if (!state.albums.has(keys.pk))
        state.albums.set(keys.pk, { pk: keys.pk, keys, owner: k.owner, def: null, checked: false, items: new Map() })
      state.invites.delete(keys.pk)
    }
  } else if (r.type === 'album') {
    const a = state.albums.get(r.album)
    if (!a || e.pubkey !== a.owner) return false
    a.def = gone ? null : parseAlbumDef(plain)
    a.checked = true
  } else if (r.type === 'shared') {
    const a = state.albums.get(r.album)
    if (!a) return false
    const photo = gone ? null : parsePhoto(plain)
    if (photo) a.items.set(coord, { scope: a.pk, id: r.id, coord, author: e.pubkey, photo, at: e.created_at })
    else a.items.delete(coord)
  }
  emit()
  return true
}

// 自分宛てに暗号化した記録は、Face ID のあとでまとめて開く（SDK のキャッシュの60秒のあいだ）
type Job = { kind: 'self'; e: Event; r: RecordType } | { kind: 'invite'; e: Event }
const jobs: Job[] = []
let working = false

function enqueue(job: Job) {
  if (jobs.some((j) => j.e.id === job.e.id)) return
  jobs.push(job)
  void work()
}

async function work() {
  if (working || state.locked) return
  working = true
  try {
    while (jobs.length || wantsBlocks()) {
      const forBlocks = wantsBlocks()
      const job = jobs[0]!
      try {
        if (forBlocks) {
          blockAsks++
          await ensureKey()
          await blocks.open()
        } else if (job.kind === 'self') {
          const plain = isDeleted(job.e) ? '' : await selfDecrypt(job.e.content)
          apply(job.e, job.r, plain)
        } else {
          await openInvite(job.e)
        }
      } catch (e) {
        if (isUserCancel(e) && !(forBlocks && !wantsBlocks())) {
          // 触れたときにやり直す（Safari は、押した処理の中でしか Face ID を出さない）
          state.locked = true
          emit()
          onNextTouch(() => {
            state.locked = false
            emit()
            void work()
          })
          return
        }
        /* 開けないものは表示しない */
      }
      if (!forBlocks) jobs.shift()
    }
  } finally {
    working = false
  }
  void refreshAlbums()
}

async function openInvite(wrap: Event) {
  const me = state.me
  if (!me) return
  const seen = await db.get<boolean>('meta', `wrap:${wrap.id}`)
  if (seen) return
  await ensureKey()
  const inv = await unwrapInvite(keys, wrap, me)
  await db.put('meta', `wrap:${wrap.id}`, true)
  if (!inv) return
  if (state.albums.has(inv.album) || declined.has(inv.album)) return
  const prev = state.invites.get(inv.album)
  if (!prev || prev.at < inv.at) {
    state.invites.set(inv.album, inv)
    void db.put('meta', `invite:${inv.album}`, inv)
  }
  void loadNames([inv.owner])
  emit()
}

/** リレーから受け取った記録を取り込む。 */
function absorb(events: Event[], from?: Album) {
  for (const e of events) {
    const r = checkEvent(e)
    if (!r) continue
    const coord = coordOf(e.pubkey, dTag(r))
    const cur = latest.get(coord)
    if (cur && (cur.id === e.id || !newer(e, cur))) continue
    if (r.type === 'lib' || r.type === 'key') {
      if (e.pubkey !== state.me) continue
      enqueue({ kind: 'self', e, r })
    } else if (from && r.album === from.pk) {
      let plain = ''
      if (!isDeleted(e)) {
        try {
          plain = openForAlbum(from.keys, e.content)
        } catch {
          continue
        }
      }
      apply(e, r, plain)
    }
  }
}

// ── 始める・読む ─────────────────────────

// プロフィール・連絡先・名前は、前回の内容をすぐ出して、裏で読み直す（共通部品 snapshot）。表示を速くするためだけ。
const SNAPSHOT = (pk: string) => `photo:people:${pk}`
let contactsAt = 0

function saveMine() {
  if (!state.me) return
  const { profile, contacts } = state
  saveSnapshot(SNAPSHOT(state.me), { profile, follows: contacts, followsAt: contactsAt, read: [], write: [], names: [...state.names] })
}

function restoreMine(pk: string) {
  const s = loadSnapshot(SNAPSHOT(pk))
  state.profile = s.profile
  state.contacts = s.follows
  contactsAt = s.followsAt
  state.names.clear()
  for (const [k, p] of s.names) state.names.set(k, p)
}

export async function start(pk: string) {
  state.me = pk
  blockAsks = 0
  blocks.start(pk)
  restoreMine(pk)
  loadDeclined(pk)
  try {
    await openDb(pk)
  } catch {
    // 端末に保存できない（プライベートブラウズなど）ときも、リレーから読んで表示する
    emit()
    return
  }
  const cached = await db.all<Cached>('records')
  // 鍵の記録を先に（アルバムがないと、アルバムの記録をあてはめられない）
  const rank = { key: 0, album: 1, lib: 2, shared: 3 }
  const order = (c: Cached) => rank[checkType(c.event)?.type ?? 'shared']
  cached.sort((a, b) => order(a) - order(b))
  for (const c of cached) {
    const r = checkType(c.event)
    if (r) apply(c.event, r, c.plain, false)
  }
  const invites = await db.all<Invite>('meta').then((xs) => xs.filter((x): x is Invite => !!x && typeof x === 'object' && 'sk' in x))
  for (const inv of invites) if (!state.albums.has(inv.album) && !declined.has(inv.album)) state.invites.set(inv.album, inv)
  const posted = await db.get<unknown[]>('meta', 'posted')
  if (Array.isArray(posted)) setPosted(posted.map(parsePosted).filter((p): p is PostedPhoto => !!p))
  emit()
}

function postedItem(p: PostedPhoto, author: string): PostedItem {
  const ref = { x: '', key: '', iv: '', type: p.type, w: p.w, h: p.h, size: 0 }
  const photo: Photo = { full: ref, thumb: ref, servers: [], taken: p.at, added: p.at, src: p.url }
  if (p.thumb) photo.thumbSrc = p.thumb
  return { scope: 'posted', id: p.id, coord: p.note, author, photo, at: p.at }
}

function setPosted(list: PostedPhoto[]) {
  const me = state.me
  if (!me) return
  state.posted.clear()
  for (const p of list) state.posted.set(p.id, postedItem(p, me))
}

/** 投稿の読み先：自分の書き込み用リレー（投稿が置いてあるところ）と yabu.me。 */
const postRelays = () => uniq([...state.relays.write, ...state.relays.read, FALLBACK]).slice(0, 6)

/** Nostr に投稿した写真を読む（kind:20 と kind:1）。消した投稿（kind:5）は出さない。読むだけ。 */
async function loadPosted(me: string) {
  const relays = postRelays()
  const [pictures, notes, deletes] = await Promise.all([
    queryAll(relays, { kinds: [KIND_PICTURE], authors: [me] }, 8),
    queryAll(relays, { kinds: [KIND_NOTE], authors: [me] }, 8),
    queryAll(relays, { kinds: [KIND_DELETE], authors: [me] }, 4),
  ])
  if (state.me !== me) return
  const gone = deletedNotes(deletes, me)
  const seen = new Set<string>()
  const list: PostedPhoto[] = []
  for (const e of [...pictures, ...notes]) {
    if (seen.has(e.id) || gone.has(e.id)) continue
    seen.add(e.id)
    list.push(...photosOfPost(e, me))
  }
  // リレーから何も返らなかったときは、端末に保存したものを残す
  if (!list.length && !pictures.length && !notes.length) return
  setPosted(list)
  void db.put('meta', 'posted', list)
  emit()
}

/** 端末に保存した記録の種類。保存する前に署名を確かめているので、ここでは形だけを見る。 */
function checkType(e: Event): RecordType | null {
  const r = parseD(e.tags.find((t) => t[0] === 'd')?.[1])
  if (!r) return null
  if ((r.type === 'album' || r.type === 'shared') && !e.tags.some((t) => t[0] === 'p' && t[1] === r.album)) return null
  return r
}


let lastLoad = 0

export async function load() {
  const me = state.me
  if (!me) return
  lastLoad = Date.now()
  const meta = await query(AGGREGATORS, { kinds: [0, 3, 10002, 10050, SERVER_LIST_KIND], authors: [me] }, 4000)
  if (state.me !== me) return
  // 読めなかったものや、保存より古い版しか返らなかったものは、前回の内容を残す
  state.profile = profileOf(newestOf(meta, me, 0)) ?? state.profile
  const follows = newestOf(meta, me, 3)
  if (follows && follows.created_at >= contactsAt) {
    state.contacts = contactsOf(follows)
    contactsAt = follows.created_at
  }
  saveMine()
  const rl = relayList(newestOf(meta, me, 10002))
  state.relays = { ...rl, inbox: inboxOf(newestOf(meta, me, 10050)) }
  peopleRelays.set(me, state.relays)
  // サーバー一覧は、自分のリレーにもあることがある
  let serverEvent = newestOf(meta, me, SERVER_LIST_KIND)
  if (!serverEvent) serverEvent = newestOf(await query(readRelays(), { kinds: [SERVER_LIST_KIND], authors: [me] }, 3000), me, SERVER_LIST_KIND)
  state.servers = serversOrDefault(serversOf(serverEvent))
  emit()
  void loadPosted(me).catch(() => {})

  const [mine, wraps, blocked] = await Promise.all([
    queryAll(readRelays(), { kinds: [KIND_APP], authors: [me] }),
    query(uniq([...state.relays.inbox, ...readRelays()]), { kinds: [KIND_WRAP], '#p': [me], '#k': [String(KIND_APP)], limit: 200 }, 5000),
    query(readRelays(), { kinds: [BLOCKS_KIND], authors: [me] }, 5000),
  ])
  if (state.me !== me) return
  const { sealed } = blocks.list
  blocks.take(blocked.filter((e) => verifyEvent(e)))
  if (blocks.list.sealed !== sealed) blockAsks = 0
  void work()
  absorb(mine.filter((e) => e.pubkey === me))
  for (const w of wraps) enqueue({ kind: 'invite', e: w })
  state.loaded = true
  emit()
  void refreshAlbums()
  void requestPersist()
}

export function refreshIfStale() {
  if (state.me && Date.now() - lastLoad > 60_000) void load()
}

async function relaysOf(pks: string[]): Promise<void> {
  const missing = pks.filter((p) => !peopleRelays.has(p))
  if (!missing.length) return
  const got = await query(AGGREGATORS, { kinds: [0, 10002, 10050], authors: missing.slice(0, 300) }, 4000)
  for (const pk of missing) {
    const rl = relayList(newestOf(got, pk, 10002))
    peopleRelays.set(pk, { ...rl, inbox: inboxOf(newestOf(got, pk, 10050)) })
    const p = profileOf(newestOf(got, pk, 0))
    if (p) state.names.set(pk, p)
  }
  saveMine()
  emit()
}

let refreshing = false
async function refreshAlbums() {
  if (refreshing || !state.me) return
  refreshing = true
  try {
    for (const a of [...state.albums.values()]) await loadAlbum(a)
  } finally {
    refreshing = false
  }
}

/** アルバムの読み先：自分の読み先、持ち主とメンバーの書き込み用リレー、yabu.me。 */
function albumRelays(a: Album): string[] {
  const people = [a.owner, ...(a.def?.members ?? [])]
  return uniq([...readRelays(), ...people.flatMap((p) => peopleRelays.get(p)?.write.slice(0, 3) ?? [])]).slice(0, 16)
}

async function loadAlbum(a: Album) {
  await relaysOf([a.owner, ...(a.def?.members ?? [])])
  const events = await queryAll(albumRelays(a), { kinds: [KIND_APP], '#p': [a.pk] }, 6)
  absorb(events, a)
  a.checked = true
  // メンバーが増えていたら、その人のリレーからも読む
  const more = (a.def?.members ?? []).filter((m) => !peopleRelays.has(m))
  if (more.length) {
    await relaysOf(more)
    absorb(await queryAll(albumRelays(a), { kinds: [KIND_APP], '#p': [a.pk] }, 6), a)
  }
  emit()
}

export async function loadNames(pks: string[]) {
  // 保存から出した名前も読み直す（relaysOf は、この起動で読んだ人を飛ばす）
  await relaysOf(uniq(pks).filter((p) => p !== state.me))
}

async function requestPersist() {
  try {
    await navigator.storage?.persist?.()
  } catch {
    /* 頼めなくても動く */
  }
}

export async function signOutAndForget(pk: string) {
  for (const p of state.pending) if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl)
  clearImageCache()
  await dropDb(pk)
  forgetSnapshot(SNAPSHOT(pk))
  blocks.forget(pk)
  await forgetPictures()
  contactsAt = 0
  try {
    localStorage.removeItem(declinedKey(pk))
  } catch {
    /* 次のサインインで上書きされる */
  }
  Object.assign(state, {
    me: null,
    profile: null,
    contacts: [],
    relays: { read: [], write: [], inbox: [] },
    servers: [],
    pending: [],
    locked: false,
    loaded: false,
  })
  state.names.clear()
  state.lib.clear()
  state.posted.clear()
  state.albums.clear()
  state.invites.clear()
  latest.clear()
  jobs.length = 0
}

// ── 並べる ─────────────────────────────

export const byTaken = (a: Item, b: Item) => a.photo.taken - b.photo.taken || a.photo.added - b.photo.added
export const byAdded = (a: Item, b: Item) => a.photo.added - b.photo.added || a.photo.taken - b.photo.taken

export function libraryItems(): LibItem[] {
  return [...state.lib.values()].filter((i) => !i.photo.trashed).sort(byTaken)
}
/** ライブラリの画面：この端末から足した写真と、Nostr に投稿した写真を、撮った（投稿した）日時の順に。 */
export function libraryView(): Item[] {
  return [...libraryItems(), ...state.posted.values()].sort(byTaken)
}
export function favoriteItems(): LibItem[] {
  return libraryItems().filter((i) => i.photo.fav)
}
export function trashedItems(): LibItem[] {
  return [...state.lib.values()].filter((i) => i.photo.trashed).sort((a, b) => a.photo.trashed! - b.photo.trashed!)
}

/** アルバムのメンバー（持ち主を含む）。 */
export function membersOf(a: Album): string[] {
  return uniq([a.owner, ...(a.def?.members ?? [])])
}

/** 自分がまだメンバーか。定義を読めていないあいだはメンバーとして扱う。 */
export function isMember(a: Album): boolean {
  if (!state.me) return false
  if (a.owner === state.me) return true
  if (!a.checked) return true
  return !!a.def && a.def.members.includes(state.me)
}

export function visibleAlbums(): Album[] {
  return [...state.albums.values()]
    .filter((a) => isMember(a) && (a.def || !a.checked))
    .sort((x, y) => (newestAdded(y) - newestAdded(x)) || albumName(x).localeCompare(albumName(y), 'ja'))
}

function newestAdded(a: Album): number {
  let n = 0
  for (const i of albumItems(a)) n = Math.max(n, i.photo.added)
  return n
}

export function albumName(a: Album): string {
  return a.def?.name || state.invites.get(a.pk)?.name || ''
}

/** アルバムの写真：メンバーが書いたもので、持ち主が隠していないもの。ブロックした人の写真は出さない。 */
export function albumItems(a: Album): SharedItem[] {
  const members = new Set(membersOf(a))
  const hidden = new Set(a.def?.hidden ?? [])
  return [...a.items.values()].filter((i) => members.has(i.author) && !hidden.has(i.coord) && !isBlocked(i.author)).sort(byAdded)
}

export function pendingFor(target: string): Pending[] {
  return state.pending.filter((p) => p.target === target)
}

export function itemsOf(scope: string): Item[] {
  if (scope === 'lib') return libraryView()
  if (scope === 'fav') return favoriteItems()
  if (scope === 'trash') return trashedItems()
  const a = state.albums.get(scope)
  return a ? albumItems(a) : []
}

export function findItem(scope: string, id: string): Item | null {
  return itemsOf(scope).find((i) => i.id === id) ?? null
}

// ── 写真を見る（取りに行って復号する） ──────────────────

const thumbUrls = new Map<string, string>()
const fullUrls = new Map<string, string>()
const inflight = new Map<string, Promise<string>>()
const THUMB_KEEP = 600
const FULL_KEEP = 8

function remember(map: Map<string, string>, x: string, url: string, keep: number) {
  map.set(x, url)
  while (map.size > keep) {
    const [k, v] = map.entries().next().value as [string, string]
    map.delete(k)
    URL.revokeObjectURL(v)
  }
}

function clearImageCache() {
  for (const u of [...thumbUrls.values(), ...fullUrls.values()]) URL.revokeObjectURL(u)
  thumbUrls.clear()
  fullUrls.clear()
}

let active = 0
const waiting: (() => void)[] = []
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 6) await new Promise<void>((r) => waiting.push(r))
  active++
  try {
    return await fn()
  } finally {
    active--
    waiting.shift()?.()
  }
}

async function fetchAndOpen(servers: string[], ref: BlobRef): Promise<Blob> {
  const cipher = await fetchBlob(servers, ref.x)
  return new Blob([(await open(cipher, ref.key, ref.iv)) as BlobPart], { type: ref.type })
}

export function thumbUrl(photo: Photo): Promise<string> {
  // 投稿した写真は、そのまま img に渡す（暗号化していない）
  if (photo.src) return Promise.resolve(photo.thumbSrc ?? photo.src)
  const ref = photo.thumb
  const hit = thumbUrls.get(ref.x)
  if (hit) {
    thumbUrls.delete(ref.x)
    thumbUrls.set(ref.x, hit)
    return Promise.resolve(hit)
  }
  const running = inflight.get(ref.x)
  if (running) return running
  const p = slot(async () => {
    let blob = await db.get<Blob>('thumbs', ref.x)
    if (!blob) {
      blob = await fetchAndOpen(photo.servers, ref)
      void db.put('thumbs', ref.x, blob)
    }
    const url = URL.createObjectURL(blob)
    remember(thumbUrls, ref.x, url, THUMB_KEEP)
    return url
  }).finally(() => inflight.delete(ref.x))
  inflight.set(ref.x, p)
  return p
}

export function fullUrl(photo: Photo): Promise<string> {
  if (photo.src) return Promise.resolve(photo.src)
  const ref = photo.full
  const hit = fullUrls.get(ref.x)
  if (hit) return Promise.resolve(hit)
  const key = `full:${ref.x}`
  const running = inflight.get(key)
  if (running) return running
  const p = fetchAndOpen(photo.servers, ref)
    .then((blob) => {
      const url = URL.createObjectURL(blob)
      remember(fullUrls, ref.x, url, FULL_KEEP)
      return url
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** 投稿した写真を取りに行く（サーバーが CORS を許していなければ失敗する）。 */
async function fetchPosted(url: string): Promise<Blob> {
  // img で先に読んだもの（CORS なし）がキャッシュに残っていると Safari が断るので、取り直す
  const res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'reload' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.blob()
}

/** 見るための写真の中身（復号した写真。投稿した写真はそのまま）。 */
export const blobOf = (item: Item): Promise<Blob> => (item.photo.src ? fetchPosted(item.photo.src) : fetchAndOpen(item.photo.servers, item.photo.full))

/** 共有シートに渡すファイル（復号した写真。投稿した写真はそのまま）。 */
export async function fileOf(item: Item): Promise<File> {
  const blob = await blobOf(item)
  const type = (item.photo.src && blob.type.startsWith('image/') ? blob.type : item.photo.full.type) || 'image/jpeg'
  const ext = ({ 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/heic': 'heic' } as Record<string, string>)[type] ?? 'jpg'
  const d = new Date(item.photo.taken * 1000)
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  return new File([blob], `IMG_${stamp}_${item.id.slice(0, 6)}.${ext}`, { type })
}

// ── 書く（人が押したときだけ） ──────────────────

/** 押した処理の中で、最初に同期に呼ぶ。 */
export function prime() {
  if (!isWarm()) void unlock().catch(() => {})
}

async function send(template: EventTemplate, relays = writeRelays()): Promise<Event> {
  const ev = await sign(template)
  markWarm()
  const ok = await publish(relays, ev)
  if (!ok.length) throw new Error('not delivered')
  return ev
}

function relaysForAlbum(a: Album): string[] {
  return uniq([...writeRelays(), ...(peopleRelays.get(a.owner)?.write.slice(0, 3) ?? [])]).slice(0, 12)
}

async function writeLib(item: LibItem, photo: Photo) {
  const r: RecordType = { type: 'lib', id: item.id }
  const plain = JSON.stringify(photo)
  const ev = await send(recordTemplate(r, await selfEncrypt(plain)))
  apply(ev, r, plain)
}

export async function setFavorite(item: LibItem, fav: boolean) {
  const photo = { ...item.photo }
  if (fav) photo.fav = true
  else delete photo.fav
  await writeLib(item, photo)
}

/** 「最近削除した項目」へ。サーバーの写真は残す（戻せる）。 */
export async function trash(items: LibItem[]) {
  for (const i of items) await writeLib(i, { ...i.photo, trashed: now() })
}

export async function restore(items: LibItem[]) {
  for (const i of items) {
    const photo = { ...i.photo }
    delete photo.trashed
    await writeLib(i, photo)
  }
}

/** 完全に削除：記録を空にして置き換え、削除を依頼し、ほかで使っていない写真をサーバーから消す。 */
export async function purge(items: LibItem[]) {
  if (!items.length) return
  const usedElsewhere = new Set<string>()
  for (const a of state.albums.values())
    for (const s of a.items.values()) if (s.author === state.me) usedElsewhere.add(s.photo.full.x), usedElsewhere.add(s.photo.thumb.x)
  for (const i of items) {
    const r: RecordType = { type: 'lib', id: i.id }
    const ev = await send(tombstoneTemplate(r))
    apply(ev, r, '')
  }
  void send(deletionTemplate(items.map((i) => i.coord))).catch(() => {})
  for (const i of items) {
    for (const ref of [i.photo.full, i.photo.thumb]) {
      if (usedElsewhere.has(ref.x)) continue
      try {
        const auth = authorization(await sign(authTemplate('delete', [ref.x])))
        await deleteBlob(i.photo.servers, ref.x, auth)
      } catch {
        /* 記録はもうないので、サーバーに残っても見られない（鍵がない） */
      }
      void db.del('thumbs', ref.x)
    }
  }
}

// ── 写真を追加する ─────────────────────────

let preparing = 0
const prepQueue: Pending[] = []
const files = new WeakMap<Pending, File>()

/** 選んだ写真を描き直して暗号化する（鍵は要らない）。終わったら、送るのを待つ。 */
export function addFiles(list: File[], target: string) {
  for (const f of list) {
    const p: Pending = { tmp: randomId(), target, status: 'preparing', w: 1, h: 1, taken: now() }
    files.set(p, f)
    state.pending.push(p)
    prepQueue.push(p)
  }
  emit()
  void runPrep()
}

async function runPrep() {
  while (prepQueue.length && preparing < 2) {
    const p = prepQueue.shift()!
    preparing++
    void (async () => {
      try {
        const prepared = await prepare(files.get(p)!)
        const [full, thumb] = await Promise.all([seal(prepared.full.bytes), seal(prepared.thumb.bytes)])
        p.sealed = { full, thumb, prepared }
        p.w = prepared.full.w
        p.h = prepared.full.h
        p.taken = prepared.taken
        p.thumbUrl = URL.createObjectURL(new Blob([prepared.thumb.bytes as BlobPart], { type: prepared.thumb.type }))
        p.status = 'waiting'
      } catch {
        p.status = 'failed'
        p.error = 'この写真は読めませんでした。'
      } finally {
        preparing--
        emit()
        void runPrep()
        if (!preparing && !prepQueue.length) void sendWaiting()
      }
    })()
  }
}

/** 送るのを待っている写真（Face ID の確認がまだ）。 */
export function waitingCount(): number {
  return state.pending.filter((p) => p.status === 'waiting').length
}

/** 鍵がキャッシュにあれば、そのまま送る。なければ、押されるのを待つ（confirmSend）。 */
async function sendWaiting() {
  if (isWarm()) await sendNow()
}

/** 「追加」を押した処理の中で呼ぶ。 */
export function confirmSend(): Promise<void> {
  void unlock().catch(() => {})
  return sendNow()
}

export function cancelWaiting() {
  for (const p of state.pending.filter((x) => x.status === 'waiting')) drop(p)
  emit()
}

export function drop(p: Pending) {
  if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl)
  state.pending = state.pending.filter((x) => x !== p)
  emit()
}

let sending = false
/** 署名して送っているところ（確認のシートを重ねて出さない）。 */
export const isSending = () => sending
async function sendNow() {
  if (sending) return
  sending = true
  try {
    // 先に、まとめて署名する（キャッシュの60秒のあいだに）
    const batch = state.pending.filter((p) => p.status === 'waiting' && p.sealed)
    for (const p of batch) {
      try {
        await signPending(p)
        p.status = 'sending'
      } catch (e) {
        if (isUserCancel(e)) {
          emit()
          return // そのまま待つ（もう一度「追加」を押せる）
        }
        p.status = 'failed'
        p.error = '写真を追加できませんでした。もう一度お試しください。'
      }
      emit()
    }
    // 送るのは2枚ずつ
    const toSend = state.pending.filter((p) => p.status === 'sending')
    let i = 0
    await Promise.all(
      [0, 1].map(async () => {
        while (i < toSend.length) await deliver(toSend[i++]!)
      }),
    )
  } finally {
    sending = false
    emit()
  }
}

async function signPending(p: Pending) {
  const s = p.sealed!
  const servers = state.servers.length ? state.servers : serversOrDefault([])
  const ref = (x: Sealed, pic: { type: string; w: number; h: number }): BlobRef => ({
    x: x.x,
    size: x.bytes.length,
    key: x.key,
    iv: x.iv,
    type: pic.type,
    w: pic.w,
    h: pic.h,
  })
  const photo: Photo = {
    full: ref(s.full, s.prepared.full),
    thumb: ref(s.thumb, s.prepared.thumb),
    servers,
    taken: s.prepared.taken,
    added: now(),
  }
  const plain = JSON.stringify(photo)
  const id = randomId()
  let r: RecordType
  let content: string
  if (p.target === 'lib') {
    r = { type: 'lib', id }
    content = await selfEncrypt(plain)
  } else {
    const a = state.albums.get(p.target)
    if (!a) throw new Error('no album')
    r = { type: 'shared', album: a.pk, id }
    content = sealForAlbum(a.keys, plain)
  }
  const record = await sign(recordTemplate(r, content))
  const authFull = authorization(await sign(authTemplate('upload', [s.full.x])))
  const authThumb = authorization(await sign(authTemplate('upload', [s.thumb.x])))
  markWarm()
  p.signed = { record, authFull, authThumb, plain }
}

async function deliver(p: Pending) {
  const s = p.sealed!
  const g = p.signed!
  try {
    const servers = (parsePhoto(g.plain)?.servers ?? state.servers)
    await upload(servers, s.thumb.bytes, s.thumb.x, g.authThumb)
    await upload(servers, s.full.bytes, s.full.x, g.authFull)
    const a = p.target === 'lib' ? null : state.albums.get(p.target)
    const ok = await publish(a ? relaysForAlbum(a) : writeRelays(), g.record)
    if (!ok.length) throw new Error('not delivered')
    // 並べる写真は、送ったものを端末にも置く（取りに行かなくてよい）
    void db.put('thumbs', s.thumb.x, new Blob([s.prepared.thumb.bytes as BlobPart], { type: s.prepared.thumb.type }))
    const r = checkEvent(g.record)
    if (r) apply(g.record, r, g.plain)
    drop(p)
  } catch (e) {
    p.status = 'failed'
    p.error = e instanceof Error && e.message === 'not delivered' ? '記録をリレーに届けられませんでした。もう一度お試しください。' : uploadErrorText(e)
    emit()
  }
}

/** やり直す（押した処理の中で呼ぶ）。署名が古ければ、署名し直す。 */
export function retry(p: Pending): Promise<void> {
  void unlock().catch(() => {})
  return (async () => {
    if (!p.sealed) return drop(p)
    if (!p.signed || p.signed.record.created_at < now() - 60 * 60) {
      p.status = 'waiting'
      emit()
      return sendNow()
    }
    p.status = 'sending'
    emit()
    await deliver(p)
  })()
}

// ── 共有アルバム ─────────────────────────

async function writeDef(a: Album, def: AlbumDef) {
  const r: RecordType = { type: 'album', album: a.pk }
  const plain = JSON.stringify(def)
  const ev = await send(recordTemplate(r, sealForAlbum(a.keys, plain)), relaysForAlbum(a))
  apply(ev, r, plain)
}

async function writeKey(a: AlbumKeys, owner: string) {
  const r: RecordType = { type: 'key', album: a.pk }
  const plain = JSON.stringify({ sk: a.sk, owner })
  const ev = await send(recordTemplate(r, await selfEncrypt(plain)))
  apply(ev, r, plain)
}

/** 参加の知らせを送る。相手の受信用のリレー（なければ読み込み用、yabu.me）へ。届いた人の一覧を返す。 */
async function sendInvites(a: Album, people: string[]): Promise<string[]> {
  const me = state.me!
  await relaysOf(people)
  await ensureKey()
  const reached: string[] = []
  for (const p of people) {
    try {
      const wrap = await wrapInvite(keys, me, a.keys, albumName(a), p)
      const rl = peopleRelays.get(p)
      const to = uniq([...(rl?.inbox.length ? rl.inbox : (rl?.read.slice(0, 3) ?? [])), FALLBACK])
      if ((await publish(to, wrap)).length) reached.push(p)
    } catch (e) {
      if (isUserCancel(e)) throw e
    }
  }
  return reached
}

export async function createAlbum(name: string, people: string[]): Promise<{ album: Album; unreached: string[] }> {
  const me = state.me
  if (!me) throw new Error('no key')
  const keys = newAlbum()
  const album: Album = { pk: keys.pk, keys, owner: me, def: null, checked: true, items: new Map() }
  state.albums.set(keys.pk, album)
  try {
    await writeKey(keys, me)
    await writeDef(album, { name, members: uniq(people.filter((p) => p !== me)), hidden: [] })
  } catch (e) {
    if (!album.def) state.albums.delete(keys.pk)
    emit()
    throw e
  }
  const reached = people.length ? await sendInvites(album, album.def!.members) : []
  return { album, unreached: album.def!.members.filter((p) => !reached.includes(p)) }
}

export async function renameAlbum(a: Album, name: string) {
  if (!a.def || a.owner !== state.me) return
  await writeDef(a, { ...a.def, name })
}

export async function addMembers(a: Album, people: string[]): Promise<string[]> {
  if (!a.def || a.owner !== state.me) return []
  const fresh = uniq(people).filter((p) => p !== a.owner && !a.def!.members.includes(p))
  if (!fresh.length) return []
  await writeDef(a, { ...a.def, members: [...a.def.members, ...fresh] })
  const reached = await sendInvites(a, fresh)
  return fresh.filter((p) => !reached.includes(p))
}

export async function removeMember(a: Album, pk: string) {
  if (!a.def || a.owner !== state.me) return
  await writeDef(a, { ...a.def, members: a.def.members.filter((m) => m !== pk) })
}

export async function acceptInvite(inv: Invite) {
  const keys = albumKeys(inv.sk)
  await writeKey(keys, inv.owner)
  state.invites.delete(inv.album)
  void db.del('meta', `invite:${inv.album}`)
  const a = state.albums.get(keys.pk)
  if (a) await loadAlbum(a)
}

export function declineInvite(inv: Invite) {
  declined.add(inv.album)
  saveDeclined()
  state.invites.delete(inv.album)
  void db.del('meta', `invite:${inv.album}`)
  emit()
}

/** 退出（メンバー）か、削除（持ち主）。自分の鍵の記録を空にする。持ち主は定義も空にする。 */
export async function leaveAlbum(a: Album) {
  if (a.owner === state.me) {
    const r: RecordType = { type: 'album', album: a.pk }
    const ev = await send(tombstoneTemplate(r), relaysForAlbum(a))
    apply(ev, r, '')
  }
  const r: RecordType = { type: 'key', album: a.pk }
  const ev = await send(tombstoneTemplate(r))
  apply(ev, r, '')
  state.albums.delete(a.pk)
  emit()
}

/** ライブラリの写真をアルバムに入れる。写真はもう送ってあるので、記録だけを書く。 */
export async function addToAlbum(a: Album, items: Item[]) {
  // 投稿した写真は入れない（暗号化した写真ではない。送り直しもしない）
  for (const i of items.filter((x) => !isPosted(x))) {
    const r: RecordType = { type: 'shared', album: a.pk, id: randomId() }
    const photo: Photo = { full: i.photo.full, thumb: i.photo.thumb, servers: i.photo.servers, taken: i.photo.taken, added: now() }
    const plain = JSON.stringify(photo)
    const ev = await send(recordTemplate(r, sealForAlbum(a.keys, plain)), relaysForAlbum(a))
    apply(ev, r, plain)
  }
}

/** アルバムから外す。自分の写真なら記録を空に、持ち主がほかの人の写真を外すなら定義の「隠す」に入れる。 */
export async function removeFromAlbum(a: Album, items: SharedItem[]) {
  const mine = items.filter((i) => i.author === state.me)
  const others = items.filter((i) => i.author !== state.me)
  for (const i of mine) {
    const r: RecordType = { type: 'shared', album: a.pk, id: i.id }
    const ev = await send(tombstoneTemplate(r), relaysForAlbum(a))
    apply(ev, r, '')
  }
  if (mine.length) void send(deletionTemplate(mine.map((i) => i.coord)), relaysForAlbum(a)).catch(() => {})
  if (others.length && a.owner === state.me && a.def)
    await writeDef(a, { ...a.def, hidden: uniq([...a.def.hidden, ...others.map((i) => i.coord)]) })
}

export function canRemove(a: Album, item: SharedItem): boolean {
  return item.author === state.me || a.owner === state.me
}

// ── 人を探す ─────────────────────────

/** npub、nprofile、hex、NIP-05 のアドレスから公開鍵。 */
export async function resolvePerson(input: string): Promise<string | null> {
  const v = input.trim().replace(/^nostr:/, '')
  if (/^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase()
  try {
    if (v.startsWith('npub1') || v.startsWith('nprofile1')) {
      const d = nip19.decode(v)
      if (d.type === 'npub') return d.data
      if (d.type === 'nprofile') return d.data.pubkey
    }
  } catch {
    return null
  }
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) || /^[^@\s]+\.[^@\s]+$/.test(v)) {
    try {
      return (await queryProfile(v.includes('@') ? v : `_@${v}`))?.pubkey ?? null
    } catch {
      return null
    }
  }
  return null
}

export async function loadContactNames() {
  await loadNames(state.contacts.slice(0, 500))
}

/** 写真を自動で読み込んでよいか：自分と、自分の連絡先（kind:3）の人だけ（foundation.family）。 */
export function mayLoadPicture(pubkey: string): boolean {
  return pubkey === state.me || state.contacts.includes(pubkey)
}

/** 参加の知らせ。ブロックした人からのものは出さない（解除すれば、また出る）。 */
export function shownInvites(): Invite[] {
  return [...state.invites.values()].filter((i) => !isBlocked(i.owner)).sort((a, b) => b.at - a.at)
}

export function invitesCount(): number {
  return shownInvites().length
}
