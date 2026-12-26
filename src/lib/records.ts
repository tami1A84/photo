// 前の、暗号化した写真とアルバムの記録（flow.upload、flow.share）。2026-12-26 からは公開の形（albums.ts）で足すので、ここは前のものを読む・直す・消すだけ。
// どれも kind:30078（NIP-78、アプリのデータ）で、中身は NIP-44 で暗号化してある。
// リレーから見えるのは、d タグ、作者、時刻、共有アルバムの p タグ（アルバムの鍵）だけ。写真、名前、メンバーは見えない。
//
//   ライブラリの写真   d = photo.atwig.xyz:lib:<id>                 中身は自分宛て（自分の鍵）
//   アルバムの鍵       d = photo.atwig.xyz:key:<アルバムの公開鍵>   中身は自分宛て（アルバムの秘密鍵と持ち主）
//   アルバムの定義     d = photo.atwig.xyz:album:<アルバムの公開鍵> 中身はアルバム宛て（名前・メンバー・隠した写真）。持ち主が書く
//   アルバムの写真     d = photo.atwig.xyz:shared:<アルバムの公開鍵>:<id>  中身はアルバム宛て。メンバーが書く
//
// 消すときは、中身を空にした版で置き換え（["deleted"] タグ）、kind:5 で削除も依頼する。

import type { Event, EventTemplate } from 'nostr-tools'
import { verifyEvent } from 'nostr-tools/pure'
import { serverUrl } from './blossom'

export const KIND_APP = 30078
export const KIND_DELETION = 5
export const APP = 'photo.atwig.xyz'
const MAX_CONTENT = 64 * 1024
const HEX64 = /^[0-9a-f]{64}$/
const ID = /^[0-9a-f]{32}$/

export type RecordType =
  | { type: 'lib'; id: string }
  | { type: 'key'; album: string }
  | { type: 'album'; album: string }
  | { type: 'shared'; album: string; id: string }

export function dTag(r: RecordType): string {
  switch (r.type) {
    case 'lib':
      return `${APP}:lib:${r.id}`
    case 'key':
      return `${APP}:key:${r.album}`
    case 'album':
      return `${APP}:album:${r.album}`
    case 'shared':
      return `${APP}:shared:${r.album}:${r.id}`
  }
}

export function parseD(d: string | undefined): RecordType | null {
  if (!d || !d.startsWith(`${APP}:`)) return null
  const parts = d.slice(APP.length + 1).split(':')
  if (parts[0] === 'lib' && parts.length === 2 && ID.test(parts[1]!)) return { type: 'lib', id: parts[1]! }
  if (parts[0] === 'key' && parts.length === 2 && HEX64.test(parts[1]!)) return { type: 'key', album: parts[1]! }
  if (parts[0] === 'album' && parts.length === 2 && HEX64.test(parts[1]!)) return { type: 'album', album: parts[1]! }
  if (parts[0] === 'shared' && parts.length === 3 && HEX64.test(parts[1]!) && ID.test(parts[2]!))
    return { type: 'shared', album: parts[1]!, id: parts[2]! }
  return null
}

export const coordOf = (author: string, d: string) => `${KIND_APP}:${author}:${d}`

/** 1枚の写真のファイル（暗号化したもの）への参照。 */
export interface BlobRef {
  /** 暗号化したバイト列の SHA-256 */
  x: string
  size: number
  key: string
  iv: string
  type: string
  w: number
  h: number
}

export interface Photo {
  full: BlobRef
  thumb: BlobRef
  /** 取りに行くサーバー（送った人のサーバー一覧） */
  servers: string[]
  /** 撮った日時（UNIX 秒） */
  taken: number
  /** 追加した日時 */
  added: number
  /** ライブラリだけ：お気に入り */
  fav?: boolean
  /** ライブラリだけ：「最近削除した項目」に入れた日時 */
  trashed?: number
  /**
   * 公開の写真（足した写真、共有アルバムの写真、Nostr に投稿した写真）：見る URL。あれば full と thumb の鍵は空で、使わない。
   * 暗号化した記録からは読まない（parsePhoto は入れない）。
   */
  src?: string
  /** 公開の写真の、格子で使う小さい写真 */
  thumbSrc?: string
}

export interface AlbumDef {
  name: string
  /** 持ち主のほかのメンバー */
  members: string[]
  /** 持ち主が隠した写真（座標） */
  hidden: string[]
}

export interface AlbumKey {
  /** アルバムの秘密鍵（hex） */
  sk: string
  owner: string
}

const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

function blobRef(v: unknown): BlobRef | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!isStr(o.x) || !HEX64.test(o.x)) return null
  if (!isStr(o.key) || !isStr(o.iv) || !isStr(o.type, 40) || !/^image\/[a-z0-9.+-]+$/.test(o.type)) return null
  if (!isNum(o.size) || !isNum(o.w) || !isNum(o.h) || o.w < 1 || o.h < 1 || o.w > 20000 || o.h > 20000) return null
  return { x: o.x, size: o.size, key: o.key, iv: o.iv, type: o.type, w: Math.round(o.w), h: Math.round(o.h) }
}

/** 復号した中身を確かめる。形が違えば null（表示しない）。 */
export function parsePhoto(json: string): Photo | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  const full = blobRef(o.full)
  const thumb = blobRef(o.thumb)
  if (!full || !thumb || !isNum(o.taken) || !isNum(o.added)) return null
  const servers = Array.isArray(o.servers) ? o.servers.map(serverUrl).filter((s): s is string => !!s).slice(0, 5) : []
  if (!servers.length) return null
  const p: Photo = { full, thumb, servers, taken: o.taken, added: o.added }
  if (o.fav === true) p.fav = true
  if (isNum(o.trashed)) p.trashed = o.trashed
  return p
}

export function parseAlbumDef(json: string): AlbumDef | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object' || !isStr(o.name, 400)) return null
  const members = Array.isArray(o.members) ? o.members.filter((m): m is string => isStr(m) && HEX64.test(m)) : []
  const hidden = Array.isArray(o.hidden) ? o.hidden.filter((h): h is string => isStr(h, 300)) : []
  return { name: o.name, members: [...new Set(members)].slice(0, 200), hidden: hidden.slice(0, 5000) }
}

export function parseAlbumKey(json: string): AlbumKey | null {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(json)
  } catch {
    return null
  }
  if (!o || typeof o !== 'object') return null
  if (!isStr(o.sk) || !HEX64.test(o.sk) || !isStr(o.owner) || !HEX64.test(o.owner)) return null
  return { sk: o.sk, owner: o.owner }
}

/** 受け取った記録のイベントを確かめる：種類、署名、d タグ、大きさ。 */
export function checkEvent(e: Event): RecordType | null {
  if (e.kind !== KIND_APP || typeof e.content !== 'string' || e.content.length > MAX_CONTENT) return null
  const r = parseD(e.tags.find((t) => t[0] === 'd')?.[1])
  if (!r) return null
  // 共有アルバムの記録は、そのアルバムの p タグを持つ
  if ((r.type === 'album' || r.type === 'shared') && !e.tags.some((t) => t[0] === 'p' && t[1] === r.album)) return null
  if (!verifyEvent(e)) return null
  return r
}

export const isDeleted = (e: Event) => e.content === '' || e.tags.some((t) => t[0] === 'deleted')

/** 同じ座標の版のうち、いちばん新しいもの（created_at、同じなら id の小さいもの）。 */
export function newer(a: Event, b: Event): boolean {
  return a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)
}

export function recordTemplate(r: RecordType, content: string, now = Math.floor(Date.now() / 1000)): EventTemplate {
  const tags = [['d', dTag(r)]]
  if (r.type === 'album' || r.type === 'shared') tags.push(['p', r.album])
  return { kind: KIND_APP, created_at: now, tags, content }
}

/** 消すときの置き換え（中身は空）。 */
export function tombstoneTemplate(r: RecordType, now = Math.floor(Date.now() / 1000)): EventTemplate {
  const t = recordTemplate(r, '', now)
  t.tags.push(['deleted'])
  return t
}

export function deletionTemplate(coords: string[], now = Math.floor(Date.now() / 1000)): EventTemplate {
  return { kind: KIND_DELETION, created_at: now, tags: [...coords.map((c) => ['a', c]), ['k', String(KIND_APP)]], content: '' }
}
