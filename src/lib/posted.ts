// Nostr に投稿した写真（暗号化していない、公開の写真）。ライブラリに一緒に並べるため、読むだけ。
// 送る・消す・アルバムに入れることはしない（もう公開されている写真で、この端末のものではない）。
// 読むもの：kind:20（NIP-68 の写真の投稿）の imeta と、kind:1 の imeta（NIP-92）と本文の写真の URL（「ポスト」はこの形）。

import type { Event } from 'nostr-tools'
import { httpsOnly } from './format'

export const KIND_NOTE = 1
export const KIND_PICTURE = 20
export const KIND_DELETE = 5

export interface PostedPhoto {
  /** 32 桁の hex（画面の #/v/lib/<id>） */
  id: string
  /** 投稿の id */
  note: string
  url: string
  /** imeta の thumb（あれば格子で使う） */
  thumb?: string
  type: string
  w: number
  h: number
  /** 投稿した日時（UNIX 秒） */
  at: number
}

// 「ポスト」の content.js と同じ区切り：空白、山括弧・引用符・全角の句読点と括弧で終わる
const URL_IN_TEXT = /https:\/\/[^\s<>"'`、。，．！？；：（）「」『』【】〈〉《》]+/giu
const TRAILING = /[)\]}.,!?;:。、）」』】〉》'"]+$/u
const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|heic)(?:[?#].*)?$/i
const IMAGE_TYPE = /^image\/(?:png|jpeg|gif|webp|avif|heic|heif)$/
const HEX64 = /^[0-9a-f]{64}$/

/** URL の拡張子から種類。わからなければ jpeg として扱う（表示は img に任せる）。 */
function typeOf(url: string): string {
  const m = /\.(png|jpe?g|gif|webp|avif|heic)(?:[?#].*)?$/i.exec(url)
  const ext = m?.[1]?.toLowerCase()
  if (ext === 'png') return 'image/png'
  if (ext === 'gif') return 'image/gif'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'avif') return 'image/avif'
  if (ext === 'heic') return 'image/heic'
  return 'image/jpeg'
}

/** 使える https の URL（ユーザー名・パスワード入りは使わない）。 */
function cleanUrl(v: unknown): string | null {
  const href = httpsOnly(v)
  if (!href) return null
  const u = new URL(href)
  if (u.username || u.password || !u.host) return null
  return u.href
}

interface Meta {
  url: string
  thumb?: string
  type?: string
  w?: number
  h?: number
}

/** imeta タグ（["imeta", "url …", "dim 1200x800", "m image/jpeg", …]）を読む。 */
function imetaOf(tag: string[]): Meta | null {
  const fields = new Map<string, string>()
  for (const part of tag.slice(1)) {
    if (typeof part !== 'string') continue
    const sp = part.indexOf(' ')
    if (sp < 1) continue
    const k = part.slice(0, sp)
    if (!fields.has(k)) fields.set(k, part.slice(sp + 1).trim())
  }
  const url = cleanUrl(fields.get('url'))
  if (!url) return null
  const m = fields.get('m')?.toLowerCase()
  // 種類が書いてあって写真でなければ（動画など）使わない
  if (m && !IMAGE_TYPE.test(m)) return null
  if (!m && !IMAGE.test(url)) return null
  const meta: Meta = { url }
  if (m) meta.type = m === 'image/heif' ? 'image/heic' : m
  const dim = /^(\d{1,5})x(\d{1,5})$/.exec(fields.get('dim') ?? '')
  if (dim) {
    const w = Number(dim[1])
    const h = Number(dim[2])
    if (w > 0 && h > 0) Object.assign(meta, { w, h })
  }
  const thumb = cleanUrl(fields.get('thumb'))
  if (thumb) meta.thumb = thumb
  return meta
}

/** 本文の写真の URL（拡張子が写真のものだけ）。 */
export function imageUrlsIn(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(URL_IN_TEXT)) {
    const url = cleanUrl(m[0].replace(TRAILING, ''))
    if (url && IMAGE.test(url)) out.push(url)
  }
  return out
}

/** 32 桁の id：投稿の id の頭と、投稿の中の何枚目か。 */
const idOf = (note: string, n: number) => note.slice(0, 30) + n.toString(16).padStart(2, '0')

/**
 * 自分の投稿の写真。作者が me でないもの、注意書き（content-warning）のある投稿は使わない。
 * 同じ投稿の同じ URL は一度だけ。1つの投稿から最大 20 枚。
 */
export function photosOfPost(e: Event, me: string): PostedPhoto[] {
  if (!e || e.pubkey !== me || !HEX64.test(e.id) || typeof e.content !== 'string' || !Array.isArray(e.tags)) return []
  if (e.kind !== KIND_NOTE && e.kind !== KIND_PICTURE) return []
  if (e.tags.some((t) => t[0] === 'content-warning')) return []
  const metas = new Map<string, Meta>()
  for (const t of e.tags) {
    if (t[0] !== 'imeta') continue
    const m = imetaOf(t)
    if (m && !metas.has(m.url)) metas.set(m.url, m)
  }
  // 本文の写真（kind:1 だけ。kind:20 は imeta が写真）
  if (e.kind === KIND_NOTE) for (const url of imageUrlsIn(e.content)) if (!metas.has(url)) metas.set(url, { url })
  const out: PostedPhoto[] = []
  for (const m of metas.values()) {
    if (out.length >= 20) break
    const p: PostedPhoto = {
      id: idOf(e.id, out.length),
      note: e.id,
      url: m.url,
      type: m.type ?? typeOf(m.url),
      w: m.w ?? 1,
      h: m.h ?? 1,
      at: e.created_at,
    }
    if (m.thumb) p.thumb = m.thumb
    out.push(p)
  }
  return out
}

/** 自分の削除の依頼（kind:5）が指す投稿の id。 */
export function deletedNotes(events: Event[], me: string): Set<string> {
  const out = new Set<string>()
  for (const e of events) {
    if (e.kind !== KIND_DELETE || e.pubkey !== me) continue
    for (const t of e.tags) if (t[0] === 'e' && typeof t[1] === 'string' && HEX64.test(t[1])) out.add(t[1])
  }
  return out
}

/** 端末に保存したものを読み直す（形だけ確かめる）。 */
export function parsePosted(v: unknown): PostedPhoto | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const url = cleanUrl(o.url)
  if (!url || typeof o.id !== 'string' || !/^[0-9a-f]{32}$/.test(o.id) || typeof o.note !== 'string' || !HEX64.test(o.note)) return null
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null)
  const at = num(o.at)
  if (!at) return null
  const p: PostedPhoto = {
    id: o.id,
    note: o.note,
    url,
    type: typeof o.type === 'string' && IMAGE_TYPE.test(o.type) ? o.type : typeOf(url),
    w: num(o.w) ?? 1,
    h: num(o.h) ?? 1,
    at,
  }
  const thumb = cleanUrl(o.thumb)
  if (thumb) p.thumb = thumb
  return p
}
