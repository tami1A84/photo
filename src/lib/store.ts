// 状態と、読み書き。端末の保存は表示を速くするためだけ（platform.safari）。
// 書き込みは、人が押したときだけ（flow.upload、flow.share、flow.delete）。

import type { Event, EventTemplate, Filter } from 'nostr-tools'
import { nip19 } from 'nostr-tools'
import { verifyEvent } from 'nostr-tools/pure'
import { queryProfile } from 'nostr-tools/nip05'
import { BLOCKS_KIND, BlockBook } from './blocks'
import { openOwn, sign as signNow } from './keys'
import { db, dropDb, openDb } from './db'
import { forgetPictures } from './pictures'
import { forgetSnapshot, loadSnapshot, saveSnapshot } from './snapshot'
import { AGGREGATORS, FALLBACK, publish, query, queryAll } from './relays'
import { OTHERS_FULL, OWN_FULL, packPlaces, readNew, unpackPlaces, type Ask, type Places, type Reading } from './since'
import { contactsOf, isValid, newestOf, profileOf, relayList, type Profile } from './nostr'
import { ensureKey, isWarm, markWarm, selfDecrypt, selfEncrypt, onNextTouch, unlock } from './unlock'
import { otherPubkey } from './signer'
import { open, randomId, sha256Hex } from './crypto'
import { ImageError, prepare, type Picture } from './image'
import {
  authTemplate,
  authorization,
  blobUrl,
  deleteBlob,
  fetchBlob,
  serversOf,
  serversOrDefault,
  uploadOrder,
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
import { albumKeys, isUserCancel, openForAlbum, type AlbumKeys } from './album'
import {
  albumRemovalTemplate,
  albumTemplate,
  favoriteTemplate,
  FILE_META,
  INVITATION_KINDS,
  isInvitationAlbum,
  isJoin,
  joinTemplate,
  parseAlbum,
  photoTemplate,
  PICTURE_SET,
  REACTION,
  removalTemplate,
  RSVP,
  shelfOf,
  splitCoord,
  type PhotoFile,
} from './albums'
import { deletedNotes, parsePosted, photosOfPost, KIND_DELETE, KIND_NOTE, KIND_PICTURE, type PostedPhoto } from './posted'

// ── 形 ─────────────────────────────

/** 前の、暗号化したライブラリの写真（2026-12-26 より前に足したもの）。 */
export interface LibItem {
  scope: 'lib'
  id: string
  coord: string
  author: string
  photo: Photo
  at: number
}

/** ライブラリの写真（公開）。 */
export interface FileItem {
  scope: 'file'
  id: string
  /** 写真の記録（kind:1063）の id */
  coord: string
  author: string
  photo: Photo
  at: number
}

export interface SharedItem {
  scope: string // アルバムの id
  id: string
  /** 写真の記録の id（前の暗号化したアルバムでは、記録の座標） */
  coord: string
  author: string
  photo: Photo
  at: number
}

/** Nostr に投稿した写真。ライブラリに並べて、アルバムに入れられる（お気に入り・削除はしない）。 */
export interface PostedItem {
  scope: 'posted'
  id: string
  /** 投稿の id */
  coord: string
  author: string
  photo: Photo
  at: number
}

export type Item = LibItem | FileItem | SharedItem | PostedItem

export const isPosted = (i: Item): i is PostedItem => i.scope === 'posted'
export const isFile = (i: Item): i is FileItem => i.scope === 'file'

export interface Album {
  /** 画面の URL に使う名前（前の暗号化したアルバムは、アルバムの公開鍵） */
  id: string
  /** 公開のアルバムの座標。なければ、前の暗号化したアルバム（見る・外す・退出だけ） */
  coord?: string
  /** 前の暗号化したアルバムを開く鍵 */
  keys?: AlbumKeys
  owner: string
  def: AlbumDef | null
  /** 招待状のアルバム：招いていなくても、出欠を答えて写真を足せる人 */
  guests: string[]
  /** アルバムの定義を読みに行ったか */
  checked: boolean
  items: Map<string, SharedItem>
  /** 共有リンクで開いた、参加していないアルバム（コレクションには並べない） */
  visitor?: boolean
}

/** まだ答えていない、共有アルバムへの招待。 */
export interface Invite {
  id: string
  coord: string
  owner: string
  name: string
  at: number
}

export type PendingStatus = 'preparing' | 'waiting' | 'sending' | 'failed'

/** 送るファイル */
type Shot = Picture & { x: string }

export interface Pending {
  tmp: string
  target: string // 'lib' かアルバムの id
  /** この端末から選んだファイルか、ライブラリの写真 */
  source: File | Item
  status: PendingStatus
  error?: string
  thumbUrl?: string
  /** 送る用意ができたもの。もう公開されている写真なら、そのファイル（送り直さない） */
  ready?: { full: Shot; thumb: Shot } | { known: PhotoFile }
  /** 署名済み（やり直すときに使う）。記録は、受け付けたサーバーごと。まだなければ、受け付けたあとに署名する */
  signed?: { at: number; auths: string[]; servers: string[]; records: Map<string, Event> }
  /** 送ってよいと押してあるもの（アルバムを作るときに選んだ写真、「追加」を押した写真）。確認のシートを出さない */
  confirmed?: boolean
}

export interface Relays {
  read: string[]
  write: string[]
}

export interface State {
  me: string | null
  profile: Profile | null
  names: Map<string, Profile>
  contacts: string[]
  relays: Relays
  servers: string[]
  lib: Map<string, LibItem>
  /** 公開したライブラリの写真 */
  files: Map<string, FileItem>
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
  relays: { read: [], write: [] },
  servers: [],
  lib: new Map(),
  files: new Map(),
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
  if (persist) {
    const put = db.put('records', coord, { event: e, plain } satisfies Cached)
    recordsKept = Promise.all([recordsKept, put]).then(([a, b]) => a && b)
  }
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
        state.albums.set(keys.pk, { id: keys.pk, keys, owner: k.owner, def: null, guests: [], checked: false, items: new Map() })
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
    if (photo) a.items.set(coord, { scope: a.id, id: r.id, coord, author: e.pubkey, photo, at: e.created_at })
    else a.items.delete(coord)
  }
  emit()
  return true
}

// 自分宛てに暗号化した記録は、Face ID のあとでまとめて開く（SDK のキャッシュの60秒のあいだ）
type Job = { e: Event; r: RecordType }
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
        } else {
          const plain = isDeleted(job.e) ? '' : await selfDecrypt(job.e.content)
          apply(job.e, job.r, plain)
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
        /* 開けないものは表示しない。次も同じところから読む */
        if (!forBlocks) recordPlaces = null
      }
      if (!forBlocks) jobs.shift()
    }
    keepRecordPlaces()
  } finally {
    working = false
  }
  void refreshAlbums()
}

/** リレーから受け取った、前の暗号化した記録を取り込む。 */
function absorb(events: Event[], from?: Album) {
  for (const e of events) {
    const r = checkEvent(e)
    if (!r) continue
    const coord = coordOf(e.pubkey, dTag(r))
    const cur = latest.get(coord)
    if (cur && (cur.id === e.id || !newer(e, cur))) continue
    if (r.type === 'lib' || r.type === 'key') {
      if (e.pubkey !== state.me) continue
      enqueue({ e, r })
    } else if (from?.keys && r.album === from.id) {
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

// ── 公開の写真とアルバム（flow.share） ─────────────────
// 受け取ったイベントをそのまま持ち、変わるたびに shelfOf で組み立て直す。
const received = new Map<string, Event>()
const OPEN_KINDS = new Set([FILE_META, REACTION, RSVP, PICTURE_SET, ...INVITATION_KINDS, KIND_DELETE])

const publicPhoto = (p: PhotoFile, at: number): Photo => {
  const ref: BlobRef = { x: p.x, key: '', iv: '', type: p.type, w: p.w ?? 1, h: p.h ?? 1, size: p.size ?? 0 }
  const photo: Photo = { full: ref, thumb: ref, servers: [], taken: at, added: at, src: p.url }
  if (p.thumb) photo.thumbSrc = p.thumb
  return photo
}
const shortId = (id: string) => id.slice(0, 32)

/** 署名を確かめて取り込む。 */
function take(events: Event[]) {
  let fresh = false
  for (const e of events) {
    if (received.has(e.id) || !(OPEN_KINDS.has(e.kind) || isJoin(e)) || !isValid(e)) continue
    received.set(e.id, e)
    fresh = true
  }
  if (!fresh) return
  arrange()
  // 端末に覚えるのは、サインインしている人の保存にだけ
  if (state.me) void db.put('meta', 'public', [...received.values()])
}

function arrange() {
  // サインインしていないときは、共有リンクで開いたアルバムだけ（自分のものは何もない）
  const me = state.me ?? ''
  const shelf = shelfOf(received.values(), me)
  state.files.clear()
  for (const p of shelf.library) {
    const photo = publicPhoto(p, p.at)
    if (shelf.favorites.has(p.id)) photo.fav = true
    state.files.set(p.id, { scope: 'file', id: shortId(p.id), coord: p.id, author: p.author, photo, at: p.at })
  }
  // 共有リンクで開いた、参加していないアルバム：持ち主から見た形で組み立てる
  const visited = [...visits.keys()]
    .filter((c) => !shelf.albums.some((a) => a.coord === c))
    .map((c) => shelfOf(received.values(), splitCoord(c)!.pubkey).albums.find((a) => a.coord === c))
    .filter((a): a is NonNullable<typeof a> => !!a)
  const ids = new Set([...shelf.albums, ...visited].map((a) => a.id))
  for (const a of state.albums.values()) if (a.coord && !ids.has(a.id)) state.albums.delete(a.id)
  for (const s of [...shelf.albums, ...visited]) {
    const items = new Map(
      s.photos.map((p): [string, SharedItem] => [p.id, { scope: s.id, id: shortId(p.id), coord: p.id, author: p.author, photo: publicPhoto(p, p.at), at: p.at }]),
    )
    const next = {
      id: s.id,
      coord: s.coord,
      owner: s.owner,
      def: { name: s.name, members: s.members, hidden: [] },
      guests: s.guests,
      checked: true,
      items,
      visitor: !shelf.albums.includes(s),
    }
    // 開いている画面が同じものを見続けられるように、中身だけを差し替える
    const cur = state.albums.get(s.id)
    if (cur) Object.assign(cur, next)
    else state.albums.set(s.id, next)
  }
  state.invites.clear()
  for (const s of shelf.invites)
    if (!declined.has(s.id)) state.invites.set(s.id, { id: s.id, coord: s.coord, owner: s.owner, name: s.name, at: s.event.created_at })
  emit()
}

// ── どこまで読んだか（since） ─────────────────────
// 読んだ中身を取り込んでから進め、端末には、中身と一度に書く。中身を保存できなければ、記録も残らない。
let places: Places = new Map()
/** 消した投稿の id（続きだけを読んでも、前に消した投稿を出さないように） */
let goneNotes = new Set<string>()
let postedList: PostedPhoto[] = []
/** 前の暗号化した記録の分。Face ID で開いて保存し終わるまで、進めない */
let recordPlaces: Places | null = null
/** 開いた記録が、すべて端末に保存できているか */
let recordsKept: Promise<boolean> = Promise.resolve(true)
const RECORDS = 'records'

const readPart = (relays: string[], ask: Ask) => readNew(relays, ask, places, (id) => received.get(id))

/** 記録を進めて、中身と一緒に保存する。 */
async function keepPlaces(...found: Places[]) {
  const me = state.me
  const mine = places
  let moved = false
  for (const [key, p] of found.flatMap((f) => [...f])) {
    const cur = mine.get(key)
    if (cur && cur.at === p.at && cur.full === p.full) continue
    mine.set(key, p)
    moved = true
  }
  if (!moved || !me) return
  const kept = await recordsKept
  if (state.me !== me || places !== mine) return
  await db.putAll('meta', [
    ['public', [...received.values()]],
    ['posted', postedList],
    ['gone', [...goneNotes]],
    ['places', packPlaces(kept ? mine : new Map([...mine].filter(([key]) => !key.startsWith(`${RECORDS} `))))],
  ])
}

function keepRecordPlaces() {
  if (!recordPlaces || jobs.length) return
  void keepPlaces(recordPlaces)
  recordPlaces = null
}

const shelfNow = () => shelfOf(received.values(), state.me!)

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
  visits.clear()
  blockAsks = 0
  blocks.start(pk)
  restoreMine(pk)
  loadDeclined(pk)
  forgetPlaces()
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
  // 保存する前に署名を確かめている
  for (const e of (await db.get<Event[]>('meta', 'public')) ?? []) received.set(e.id, e)
  arrange()
  const posted = await db.get<unknown[]>('meta', 'posted')
  if (Array.isArray(posted)) setPosted(posted.map(parsePosted).filter((p): p is PostedPhoto => !!p))
  const gone = await db.get<unknown[]>('meta', 'gone')
  // 中身がそろっているときだけ、続きから読む
  if (Array.isArray(posted) && Array.isArray(gone)) {
    goneNotes = new Set(gone.filter((id): id is string => typeof id === 'string'))
    places = unpackPlaces(await db.get('meta', 'places'))
  }
  emit()
}

function postedItem(p: PostedPhoto, author: string): PostedItem {
  const ref = { x: '', key: '', iv: '', type: p.type, w: p.w, h: p.h, size: 0 }
  const photo: Photo = { full: ref, thumb: ref, servers: [], taken: p.at, added: p.at, src: p.url }
  if (p.thumb) photo.thumbSrc = p.thumb
  return { scope: 'posted', id: p.id, coord: p.note, author, photo, at: p.at }
}

function forgetPlaces() {
  places = new Map()
  goneNotes = new Set()
  postedList = []
  recordPlaces = null
  recordsKept = Promise.resolve(true)
}

function setPosted(list: PostedPhoto[]) {
  const me = state.me
  if (!me) return
  postedList = list
  state.posted.clear()
  for (const p of list) state.posted.set(p.id, postedItem(p, me))
}

/** 投稿の読み先：自分の書き込み用リレー（投稿が置いてあるところ）と yabu.me。 */
const postRelays = () => uniq([...state.relays.write, ...state.relays.read, FALLBACK]).slice(0, 6)

/**
 * 公開したものを読む：Nostr に投稿した写真（kind:20 と kind:1）、ライブラリの写真（kind:1063）、共有アルバム。
 * 消した投稿（kind:5）は出さない。
 */
async function loadPublic(me: string) {
  const relays = postRelays()
  const own = (name: string, filter: Filter, pages: number) => readPart(relays, { name, filter: { ...filter, authors: [me] }, every: OWN_FULL, pages })
  const near = (name: string, filter: Filter, every: number) => readPart(readRelays(), { name, filter: { ...filter, '#l': ['album'], limit: 500 }, every })
  const parts = await Promise.all([
    own('pictures', { kinds: [KIND_PICTURE] }, 8),
    own('notes', { kinds: [KIND_NOTE] }, 8),
    own('deletes', { kinds: [KIND_DELETE] }, 4),
    own('files', { kinds: [FILE_META, RSVP] }, 8),
    own('likes', { kinds: [REACTION], '#k': [String(FILE_META)] }, 4),
    near('albums', { kinds: [PICTURE_SET, ...INVITATION_KINDS], authors: [me] }, OWN_FULL),
    near('invited', { kinds: [PICTURE_SET], '#p': [me] }, OTHERS_FULL),
  ])
  if (state.me !== me) return
  const [pictures, notes, deletes, mine, likes, albums, invited] = parts
  // 削除の依頼は、写真・お気に入り・アルバムのものだけを取り込む（ほかの種類は使わない）
  const ours = deletes.events.filter((e) => e.tags.some((t) => t[0] === 'k' && OPEN_KINDS.has(Number(t[1]))))
  take([...ours, ...mine.events, ...likes.events, ...albums.events, ...invited.events])
  mergePosted(me, pictures, notes, deletes)
  void keepPlaces(...parts.map((p) => p.places))
  void loadAnswered(me)
  void loadNames([...state.invites.values()].map((i) => i.owner))
}

/** 投稿した写真に、読めた分を足す。消した投稿は外す。 */
function mergePosted(me: string, pictures: Reading, notes: Reading, deletes: Reading) {
  for (const id of deletedNotes(deletes.events, me)) goneNotes.add(id)
  const read = new Map([...pictures.events, ...notes.events].map((e) => [e.id, e]))
  // どのリレーからも全部を読めたときは、読めたものに入れ替える（どのリレーにもなくなった投稿は、出さない）
  const all = pictures.whole && notes.whole && read.size > 0
  const list = [...(all ? [] : postedList.filter((p) => !read.has(p.note))), ...[...read.values()].flatMap((e) => photosOfPost(e, me))].filter(
    (p) => !goneNotes.has(p.note),
  )
  setPosted(list)
  void db.put('meta', 'posted', list)
  emit()
}

/** 参加・未定と答えた招待状のうち、共有アルバムのあるもの。そのあと、アルバムの中身を読む。 */
async function loadAnswered(me: string) {
  const hosts = uniq(
    [...received.values()]
      .filter((e) => e.kind === RSVP && e.pubkey === me && e.tags.some((t) => t[0] === 'status' && (t[1] === 'accepted' || t[1] === 'tentative')))
      .map((e) => splitCoord(e.tags.find((t) => t[0] === 'a')?.[1] ?? '')?.pubkey ?? ''),
  ).filter((p) => p && p !== me)
  if (hosts.length) {
    const got = await query(readRelays(), { kinds: INVITATION_KINDS, authors: hosts.slice(0, 300), '#l': ['album'], limit: 500 })
    if (state.me !== me) return
    take(got)
  }
  await refreshAlbums()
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
  const meta = await query(AGGREGATORS, { kinds: [0, 3, 10002, SERVER_LIST_KIND], authors: [me] }, 4000)
  if (state.me !== me) return
  // 読めなかったものや、保存より古い版しか返らなかったものは、前回の内容を残す
  state.profile = profileOf(newestOf(meta, me, 0)) ?? state.profile
  const follows = newestOf(meta, me, 3)
  if (follows && follows.created_at >= contactsAt) {
    state.contacts = contactsOf(follows)
    contactsAt = follows.created_at
  }
  saveMine()
  state.relays = relayList(newestOf(meta, me, 10002))
  peopleRelays.set(me, state.relays)
  // サーバー一覧は、自分のリレーにもあることがある
  let serverEvent = newestOf(meta, me, SERVER_LIST_KIND)
  if (!serverEvent) serverEvent = newestOf(await query(readRelays(), { kinds: [SERVER_LIST_KIND], authors: [me] }, 3000), me, SERVER_LIST_KIND)
  state.servers = serversOrDefault(serversOf(serverEvent))
  emit()
  void loadPublic(me).catch(() => {})

  const [mine, blocked] = await Promise.all([
    readPart(readRelays(), { name: RECORDS, filter: { kinds: [KIND_APP], authors: [me] }, every: OWN_FULL, pages: 8 }),
    query(readRelays(), { kinds: [BLOCKS_KIND], authors: [me] }, 5000),
  ])
  if (state.me !== me) return
  const { sealed } = blocks.list
  blocks.take(blocked.filter((e) => verifyEvent(e)))
  if (blocks.list.sealed !== sealed) blockAsks = 0
  void work()
  absorb(mine.events.filter((e) => e.pubkey === me))
  take(mine.events.filter(isJoin))
  recordPlaces = mine.places
  keepRecordPlaces()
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
  const got = await query(AGGREGATORS, { kinds: [0, 10002], authors: missing.slice(0, 300) }, 4000)
  for (const pk of missing) {
    peopleRelays.set(pk, relayList(newestOf(got, pk, 10002)))
    const p = profileOf(newestOf(got, pk, 0))
    if (p) state.names.set(pk, p)
  }
  saveMine()
  emit()
}

let refreshing = false
let again = false
async function refreshAlbums() {
  if (!state.me) return
  // 読んでいるあいだに増えたアルバムは、終わってからもう一度回って読む
  if (refreshing) return void (again = true)
  refreshing = true
  try {
    do {
      again = false
      for (const a of [...state.albums.values()]) await (a.coord ? loadOpen(a, a.coord) : loadOld(a))
    } while (again && state.me)
  } finally {
    refreshing = false
  }
}

/** アルバムの読み先：自分の読み先、持ち主とメンバーの書き込み用リレー、yabu.me。 */
function albumRelays(a: Album): string[] {
  const people = [a.owner, ...(a.def?.members ?? [])]
  const hints = (a.coord && visits.get(a.coord)?.relays) || []
  return uniq([...hints, ...readRelays(), ...people.flatMap((p) => peopleRelays.get(p)?.write.slice(0, 3) ?? [])]).slice(0, 16)
}

/** 公開のアルバムの、いちばん新しい版、写真、出欠、外した写真。 */
async function loadOpen(a: Album, coord: string) {
  const c = splitCoord(coord)!
  const me = state.me
  await relaysOf(membersOf(a))
  const relays = albumRelays(a)
  const [heads, gone, inside] = await Promise.all([
    query(relays, { kinds: [c.kind], authors: [c.pubkey], '#d': [c.d] }),
    query(relays, { kinds: [KIND_DELETE], authors: [c.pubkey], '#a': [coord] }),
    readPart(relays, { name: `in:${coord}`, filter: { kinds: isInvitationAlbum({ coord }) ? [FILE_META, RSVP] : [FILE_META], '#a': [coord] }, every: OTHERS_FULL, pages: 4 }),
  ])
  // 前に読んだ写真も、消されていないかを見る
  const ids = uniq(
    [...received.values(), ...inside.events].filter((e) => e.kind === FILE_META && e.tags.some((t) => t[0] === 'a' && t[1] === coord)).map((e) => e.id),
  )
  for (let i = 0; i < ids.length; i += 200) gone.push(...(await query(relays, { kinds: [KIND_DELETE], '#e': ids.slice(i, i + 200), limit: 500 }, 4000)))
  take([...gone, ...heads, ...inside.events])
  if (state.me === me) void keepPlaces(inside.places)
  void loadNames([...a.items.values()].map((i) => i.author))
}

/** 前の暗号化したアルバム。 */
async function loadOld(a: Album) {
  await relaysOf([a.owner, ...(a.def?.members ?? [])])
  const events = await queryAll(albumRelays(a), { kinds: [KIND_APP], '#p': [a.id] }, 6)
  absorb(events, a)
  a.checked = true
  // メンバーが増えていたら、その人のリレーからも読む
  const more = (a.def?.members ?? []).filter((m) => !peopleRelays.has(m))
  if (more.length) {
    await relaysOf(more)
    absorb(await queryAll(albumRelays(a), { kinds: [KIND_APP], '#p': [a.id] }, 6), a)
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
  visits.clear()
  for (const p of state.pending) if (p.thumbUrl?.startsWith('blob:')) URL.revokeObjectURL(p.thumbUrl)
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
    relays: { read: [], write: [] },
    servers: [],
    pending: [],
    locked: false,
    loaded: false,
  })
  state.names.clear()
  forgetPlaces()
  received.clear()
  state.lib.clear()
  state.files.clear()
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
/** ライブラリの画面：足した写真と、Nostr に投稿した写真を、足した（投稿した）日時の順に。前の暗号化した写真は、撮った日時。 */
export function libraryView(): Item[] {
  return [...libraryItems(), ...state.files.values(), ...state.posted.values()].sort(byTaken)
}
export function favoriteItems(): Item[] {
  return libraryView().filter((i) => i.photo.fav)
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
  if (!state.me || a.visitor) return false
  if (a.coord || a.owner === state.me) return true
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
  return a.def?.name ?? ''
}

/** アルバムの写真：メンバー（招待状なら、答えた人も）のもの。ブロックした人の写真は出さない。 */
export function albumItems(a: Album): SharedItem[] {
  const members = new Set([...membersOf(a), ...a.guests])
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

// 前の暗号化した写真は、記録を書き直す。公開した写真は、お気に入り（kind:7）を足すか、取り消す
async function writeLib(item: LibItem, photo: Photo) {
  const r: RecordType = { type: 'lib', id: item.id }
  const plain = JSON.stringify(photo)
  const ev = await send(recordTemplate(r, await selfEncrypt(plain)))
  apply(ev, r, plain)
}

export async function setFavorite(item: LibItem | FileItem, fav: boolean) {
  if (isFile(item)) {
    const likes = shelfNow().favorites.get(item.coord) ?? []
    if (fav !== !!likes.length) take([await send(fav ? favoriteTemplate(item.coord) : removalTemplate(likes, REACTION))])
    return
  }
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

/** ライブラリの写真を削除：公開した写真はすぐに削除を依頼し、前の暗号化した写真は「最近削除した項目」へ。 */
export async function deleteItems(items: (LibItem | FileItem)[]) {
  const files = items.filter(isFile)
  if (files.length) await deleteFiles(files)
  await trash(items.filter((i): i is LibItem => !isFile(i)))
}

/** 公開した写真：記録の削除を依頼し、ほかで使っていないファイルを、写真のサーバーからも消すよう頼む。 */
async function deleteFiles(items: FileItem[]) {
  take([await send(removalTemplate(items.map((i) => i.coord), FILE_META))])
  const me = state.me!
  const urls = [
    ...[...state.files.values(), ...state.posted.values()].flatMap((i) => [i.photo.src, i.photo.thumbSrc]),
    ...[...state.albums.values()].flatMap((a) => [...a.items.values()].filter((i) => i.author === me).flatMap((i) => [i.photo.src, i.photo.thumbSrc])),
  ]
  for (const url of new Set(items.flatMap((i) => [i.photo.src, i.photo.thumbSrc]))) {
    const hash = url && hashIn(url)
    if (!hash || urls.some((u) => u?.includes(hash))) continue
    try {
      await deleteBlob([url.slice(0, url.indexOf(`/${hash}`))], hash, authorization(await sign(authTemplate('delete', [hash]))))
    } catch {
      /* 記録の削除は頼んである */
    }
  }
}

/** URL の中の、ファイルの SHA-256（Blossom の URL）。 */
const hashIn = (url: string) => /\/([0-9a-f]{64})(?:\.[a-z0-9]+)?$/i.exec(url)?.[1] ?? null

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

/** 選んだ写真を送る用意をする（鍵は要らない）。終わったら、確認の「追加」を待つ。target は 'lib' かアルバムの id。 */
/** confirmed：もう送ってよいと押してある（アルバムを作るときに選んだ写真）。用意ができたら、確認を出さずに送る。 */
export function addPhotos(list: (File | Item)[], target: string, confirmed = false) {
  for (const source of list) {
    const p: Pending = { tmp: randomId(), target, source, status: 'preparing' }
    if (confirmed) p.confirmed = true
    state.pending.push(p)
    prepQueue.push(p)
  }
  emit()
  void runPrep()
}

const shot = async (pic: Picture): Promise<Shot> => ({ ...pic, x: await sha256Hex(pic.bytes) })

/** 送るもの：選んだファイルは描き直す。前の暗号化した写真は開いて、別の公開の写しにする。公開した写真は、そのまま指す。 */
async function readyFor(source: File | Item): Promise<NonNullable<Pending['ready']>> {
  if (source instanceof Blob) {
    const { full, thumb } = await prepare(source)
    return { full: await shot(full), thumb: await shot(thumb) }
  }
  const { photo } = source
  if (!photo.src) {
    const plain = async (ref: BlobRef) => {
      const blob = await fetchAndOpen(photo.servers, ref)
      return shot({ bytes: new Uint8Array(await blob.arrayBuffer()), type: ref.type, w: ref.w, h: ref.h })
    }
    return { full: await plain(photo.full), thumb: await plain(photo.thumb) }
  }
  const x = photo.full.x || hashIn(photo.src) || (await sha256Hex(new Uint8Array(await (await fetchPosted(photo.src)).arrayBuffer())))
  const known: PhotoFile = { url: photo.src, x: x.toLowerCase(), type: photo.full.type }
  if (photo.full.size) known.size = photo.full.size
  if (photo.full.w > 1 && photo.full.h > 1) Object.assign(known, { w: photo.full.w, h: photo.full.h })
  if (photo.thumbSrc) known.thumb = photo.thumbSrc
  return { known }
}

async function runPrep() {
  while (prepQueue.length && preparing < 2) {
    const p = prepQueue.shift()!
    preparing++
    void (async () => {
      try {
        const ready = await readyFor(p.source)
        p.ready = ready
        if ('known' in ready) p.thumbUrl = ready.known.thumb ?? ready.known.url
        else p.thumbUrl = URL.createObjectURL(new Blob([ready.thumb.bytes as BlobPart], { type: ready.thumb.type }))
        p.status = 'waiting'
      } catch (e) {
        p.status = 'failed'
        p.error =
          e instanceof ImageError && e.code === 'heic'
            ? 'HEICの写真は、このブラウザでは読めません。'
            : 'この写真は読めませんでした。'
      } finally {
        preparing--
        emit()
        void runPrep()
        if (p.confirmed && p.status === 'waiting') void sendNow()
      }
    })()
  }
}

/** 送るのを待っている写真（「追加」を押すまで、何も外へ出さない）。 */
export function waitingCount(): number {
  return state.pending.filter((p) => p.status === 'waiting' && !p.confirmed).length
}

/** 「追加」を押した処理の中で呼ぶ。 */
export function confirmSend(): Promise<void> {
  void unlock().catch(() => {})
  for (const p of state.pending) if (p.status === 'waiting') p.confirmed = true
  return sendNow()
}

export function cancelWaiting() {
  for (const p of state.pending.filter((x) => x.status === 'waiting' && !x.confirmed)) drop(p)
  emit()
}

export function drop(p: Pending) {
  if (p.thumbUrl?.startsWith('blob:')) URL.revokeObjectURL(p.thumbUrl)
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
    const batch = state.pending.filter((p) => p.status === 'waiting' && p.ready && p.confirmed)
    // 選んだ順に並ぶように、1秒ずつずらす
    let at = now() - batch.length
    for (const p of batch) {
      try {
        await signPending(p, ++at)
        p.status = 'sending'
      } catch (e) {
        if (isUserCancel(e)) {
          // Face ID を閉じた：送らずに待ち、確認のシートで「追加」を押せるようにする（押した処理の中でなら Face ID が出る）
          for (const q of batch) if (q.status === 'waiting') delete q.confirmed
          emit()
          return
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
  // 送っているあいだに用意ができたもの
  if (state.pending.some((p) => p.status === 'waiting' && p.ready && p.confirmed)) void sendNow()
}

async function signPending(p: Pending, at: number) {
  const ready = p.ready!
  const album = p.target === 'lib' ? null : state.albums.get(p.target)?.coord
  if (album === undefined) throw new Error('no album')
  const records = new Map<string, Event>()
  const auths: string[] = []
  const servers = 'known' in ready ? [] : uploadOrder(state.servers)
  if ('known' in ready) records.set('', await sign(photoTemplate(ready.known, album, at)))
  else {
    const { full, thumb } = ready
    // URL はサーバーごとに決まるので、どこが受け付けてもよいように、先にまとめて署名する（キャッシュの60秒のあいだに）。
    // 拡張機能と署名アプリは、署名のたびに確認を出すことがあるので、受け付けたサーバーの分だけを、あとで署名する（deliver）
    if (!otherPubkey()) for (const s of servers) records.set(s, await sign(photoTemplate(fileAt(s, ready), album, at)))
    for (const f of [thumb, full]) auths.push(authorization(await sign(authTemplate('upload', [f.x]))))
  }
  p.signed = { at, auths, servers, records }
}

const fileAt = (s: string, { full, thumb }: { full: Shot; thumb: Shot }): PhotoFile => ({
  url: blobUrl(s, full.x, full.type),
  x: full.x,
  type: full.type,
  size: full.bytes.length,
  w: full.w,
  h: full.h,
  thumb: blobUrl(s, thumb.x, thumb.type),
})

async function deliver(p: Pending) {
  const ready = p.ready!
  const g = p.signed!
  try {
    let server = ''
    if (!('known' in ready)) server = await upload(g.servers, [ready.thumb, ready.full].map((f, i) => ({ ...f, auth: g.auths[i]! })))
    const a = p.target === 'lib' ? null : state.albums.get(p.target)
    let record = g.records.get(server)
    if (!record) {
      if ('known' in ready || (a !== null && !a?.coord)) throw new Error('no album')
      record = await sign(photoTemplate(fileAt(server, ready), a?.coord ?? null, g.at))
      g.records.set(server, record)
    }
    const ok = await publish(a ? relaysForAlbum(a) : writeRelays(), record)
    if (!ok.length) throw new Error('not delivered')
    take([record])
    drop(p)
  } catch (e) {
    p.status = 'failed'
    p.error =
      e instanceof Error && e.message === 'not delivered'
        ? '記録をリレーに届けられませんでした。もう一度お試しください。'
        : isUserCancel(e)
          ? '写真を追加できませんでした。もう一度お試しください。'
          : uploadErrorText(e)
    emit()
  }
}

/** やり直す（押した処理の中で呼ぶ）。署名が古ければ、署名し直す。 */
export function retry(p: Pending): Promise<void> {
  void unlock().catch(() => {})
  return (async () => {
    if (!p.ready) return drop(p)
    p.confirmed = true
    if (!p.signed || p.signed.at < now() - 60 * 60) {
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

/** アルバムの版を送る先：自分の書き込み用リレーと、招いた人の読み込み用リレー。 */
async function relaysToInvite(people: string[]): Promise<string[]> {
  await relaysOf(people)
  return uniq([...writeRelays(), ...people.flatMap((p) => peopleRelays.get(p)?.read.slice(0, 2) ?? [])]).slice(0, 16)
}

export async function createAlbum(name: string, people: string[]): Promise<Album> {
  const me = state.me
  if (!me) throw new Error('no key')
  const ev = await send(albumTemplate(name, people.filter((p) => p !== me)), await relaysToInvite(people))
  take([ev])
  const album = state.albums.get(parseAlbum(ev)?.id ?? '')
  if (!album) throw new Error('not parsed')
  return album
}

const headOf = (a: Album) => shelfNow().albums.find((s) => s.coord === a.coord)?.event

/** 自分のアルバムを書き直す。直前にリレーの最新を読む。 */
async function changeAlbum(a: Album, change: (def: AlbumDef) => { name: string; members: string[] }) {
  if (!a.coord || a.owner !== state.me || isInvitationAlbum({ coord: a.coord })) return
  const c = splitCoord(a.coord)!
  take(await query(uniq([...readRelays(), ...writeRelays()]), { kinds: [c.kind], authors: [c.pubkey], '#d': [c.d] }, 4000))
  const prev = headOf(a)
  if (!prev || !a.def) throw new Error('no album')
  const before = a.def.members
  const next = change(a.def)
  take([await send(albumTemplate(next.name, next.members, prev), await relaysToInvite(uniq([...before, ...next.members])))])
}

export const renameAlbum = (a: Album, name: string) => changeAlbum(a, (d) => ({ ...d, name }))
export const addMembers = (a: Album, people: string[]) => changeAlbum(a, (d) => ({ ...d, members: uniq([...d.members, ...people]).filter((p) => p !== a.owner) }))
export const removeMember = (a: Album, pk: string) => changeAlbum(a, (d) => ({ ...d, members: d.members.filter((m) => m !== pk) }))

export async function acceptInvite(inv: Invite) {
  take([await send(joinTemplate(inv.coord, true, shelfNow().joins.get(inv.coord)))])
  const a = state.albums.get(inv.id)
  if (a) await loadOpen(a, inv.coord)
}

// ── 共有リンク（flow.share） ─────────────────
// リンクは、アルバムの naddr に持ち主のリレーを2つ添えたもの。開いた人をメンバーにはしない。

/** 共有リンクで開いたアルバム：座標 → リレーの手がかりと、読み終えたか。 */
const visits = new Map<string, { relays: string[]; done: boolean }>()

/** 共有リンクを出せるのは、このアプリで作った公開のアルバムだけ。 */
export const canLink = (a: Album) => !!a.coord && splitCoord(a.coord)?.kind === PICTURE_SET

export function albumLink(a: Album): string {
  const c = splitCoord(a.coord!)!
  const relays = (a.owner === state.me ? writeRelays() : albumRelays(a)).filter((r) => r !== FALLBACK).slice(0, 2)
  return `${location.origin}/#/a/${nip19.naddrEncode({ kind: c.kind, pubkey: c.pubkey, identifier: c.d, relays })}`
}

/** 画面の場所の naddr を読む（リレーの手がかり付きでもよい）。このアプリのアルバムでなければ null。 */
export function readLink(s: string): { id: string; coord: string; relays: string[] } | null {
  try {
    const d = nip19.decode(s)
    if (d.type !== 'naddr' || d.data.kind !== PICTURE_SET) return null
    const { kind, pubkey, identifier } = d.data
    return {
      id: nip19.naddrEncode({ kind, pubkey, identifier }),
      coord: `${kind}:${pubkey}:${identifier}`,
      relays: (d.data.relays ?? []).filter((r) => /^wss:\/\/[^\s/]+/.test(r)).slice(0, 4),
    }
  } catch {
    return null
  }
}

/** 共有リンクのアルバムを読みに行く（一度だけ）。 */
export function visit(link: { coord: string; relays: string[] }) {
  const cur = visits.get(link.coord)
  const found = [...state.albums.values()].some((a) => a.coord === link.coord)
  // 読んでいるとき・見つかったときは読み直さない（見つからなかったら、開き直したときにもう一度）
  if (cur && (!cur.done || found)) {
    cur.relays = uniq([...link.relays, ...cur.relays]).slice(0, 4)
    return
  }
  const v = { relays: uniq([...link.relays, ...(cur?.relays ?? [])]).slice(0, 4), done: false }
  visits.set(link.coord, v)
  void loadVisit(link.coord)
    .catch(() => {})
    .finally(() => {
      v.done = true
      emit()
    })
}

/** 共有リンクのアルバムを、まだ読んでいるか（読み終えて見つからなければ false）。 */
export const visiting = (coord: string) => visits.get(coord)?.done === false

async function loadVisit(coord: string) {
  const c = splitCoord(coord)!
  await relaysOf([c.pubkey])
  const relays = uniq([...(visits.get(coord)?.relays ?? []), ...readRelays(), ...(peopleRelays.get(c.pubkey)?.write.slice(0, 3) ?? [])]).slice(0, 16)
  const [heads, gone] = await Promise.all([
    query(relays, { kinds: [c.kind], authors: [c.pubkey], '#d': [c.d] }),
    query(relays, { kinds: [KIND_DELETE], authors: [c.pubkey], '#a': [coord] }),
  ])
  take([...gone, ...heads])
  const a = [...state.albums.values()].find((x) => x.coord === coord)
  if (a) await loadOpen(a, coord)
}

/** 招かれた人か（持ち主が人に選んだ）。 */
export const isInvited = (a: Album) => !!state.me && a.owner !== state.me && !!a.def?.members.includes(state.me)

/** 共有リンクで開いたアルバムに参加する（招かれた人だけ）。 */
export async function joinAlbum(a: Album) {
  if (!a.coord || !isInvited(a)) return
  take([await send(joinTemplate(a.coord, true, shelfNow().joins.get(a.coord)))])
  await loadOpen(a, a.coord)
}

export function declineInvite(inv: Invite) {
  declined.add(inv.id)
  saveDeclined()
  state.invites.delete(inv.id)
  emit()
}

/** 退出（メンバー）か、削除（持ち主）。招待状のアルバムは「招待状」でだけ変える。 */
export async function leaveAlbum(a: Album) {
  if (a.coord) {
    if (isInvitationAlbum({ coord: a.coord })) return
    const shelf = shelfNow()
    const event = shelf.albums.find((s) => s.coord === a.coord)?.event
    if (!event) return
    if (a.owner === state.me) take([await send(albumRemovalTemplate({ coord: a.coord, event }), await relaysToInvite(a.def?.members ?? []))])
    else take([await send(joinTemplate(a.coord, false, shelf.joins.get(a.coord)))])
    return
  }
  // 前の暗号化したアルバム：自分の鍵の記録を空にする。持ち主は定義も空にする
  if (a.owner === state.me) {
    const r: RecordType = { type: 'album', album: a.id }
    const ev = await send(tombstoneTemplate(r), relaysForAlbum(a))
    apply(ev, r, '')
  }
  const r: RecordType = { type: 'key', album: a.id }
  const ev = await send(tombstoneTemplate(r))
  apply(ev, r, '')
  state.albums.delete(a.id)
  emit()
}

/** 自分の写真をアルバムから外す（ほかの人の写真は外せない。「招待状」と同じ）。 */
export async function removeFromAlbum(a: Album, items: SharedItem[]) {
  const mine = items.filter(canRemove)
  if (!mine.length) return
  if (a.coord) return take([await send(removalTemplate(mine.map((i) => i.coord), FILE_META), relaysForAlbum(a))])
  for (const i of mine) {
    const r: RecordType = { type: 'shared', album: a.id, id: i.id }
    const ev = await send(tombstoneTemplate(r), relaysForAlbum(a))
    apply(ev, r, '')
  }
  void send(deletionTemplate(mine.map((i) => i.coord)), relaysForAlbum(a)).catch(() => {})
}

export const canRemove = (item: SharedItem): boolean => item.author === state.me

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
