// 写真のサーバー（Blossom：BUD-01・02・03）。送るのは、描き直した写真（公開、flow.upload）。前の暗号化した写真は、取りに行くだけ。
// 送り先は、ご自身のサーバー一覧（kind:10063）の並び。なければ規定のサーバー（「ポスト」と同じ、オーナーの指定）。先頭が断ったら、次へ送る。
// 認証は kind:24242（t は upload か delete、x は SHA-256、expiration）。

import type { Event, EventTemplate } from 'nostr-tools'
import { sha256Hex } from './crypto'

export const SERVER_LIST_KIND = 10063
export const AUTH_KIND = 24242
/** 一覧がないときの規定のサーバー。先頭から試し、2つめは予備（オーナーの指定、2026-12-27）。 */
export const DEFAULT_SERVERS = ['https://blossom.band', 'https://blossom.primal.net']
export const MAX_SERVERS = 3
/** 送るときの認証の有効時間。たくさんの写真をまとめて送るあいだ、使い続けられるように。 */
const AUTH_SECONDS = 2 * 60 * 60
/** 受け取るバイト列の上限（壊れたサーバーから大きなものを読まない）。 */
const MAX_BYTES = 64 * 1024 * 1024

export type UploadCode = 'auth' | 'payment' | 'refused' | 'size' | 'busy' | 'type' | 'network' | 'failed'

export class UploadError extends Error {
  /** server：つながらなかった写真のサーバー（network のとき） */
  constructor(
    readonly code: UploadCode,
    readonly server = '',
  ) {
    super(code)
    this.name = 'UploadError'
  }
}

const REASON: Record<number, UploadCode> = { 401: 'auth', 402: 'payment', 403: 'refused', 413: 'size', 415: 'type', 429: 'busy' }

/** サーバーの URL：https だけ、末尾の / を除く。 */
export function serverUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 256) return null
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'https:' || !u.host || u.username || u.password || u.search || u.hash) return null
    return u.href.replace(/\/+$/, '')
  } catch {
    return null
  }
}

/** kind:10063 の server タグを、並びのとおりに。 */
export function serversOf(event: Event | null): string[] {
  const out: string[] = []
  for (const t of event?.tags ?? []) {
    if (t[0] !== 'server') continue
    const s = serverUrl(t[1])
    if (s && !out.includes(s)) out.push(s)
  }
  return out.slice(0, MAX_SERVERS)
}

export function serversOrDefault(listed: string[]): string[] {
  return listed.length ? listed.slice(0, MAX_SERVERS) : [...DEFAULT_SERVERS]
}

/**
 * 送る順：ご自身の一覧（なければ規定）のあとに、まだ入っていない規定のサーバー。
 * 一覧のサーバーがみな答えなくても、写真を足せるように（一覧そのものは書き換えない）。
 */
export function uploadOrder(listed: string[]): string[] {
  return [...new Set([...serversOrDefault(listed), ...DEFAULT_SERVERS])]
}

/** この起動で、つながらなかったサーバー。次の写真からは後ろに回す（1枚ごとに待たないように）。 */
const down = new Set<string>()
export const forgetDown = () => down.clear()

export function authTemplate(verb: 'upload' | 'delete', hashes: string[], now = Math.floor(Date.now() / 1000)): EventTemplate {
  return {
    kind: AUTH_KIND,
    created_at: now,
    tags: [['t', verb], ...hashes.map((x) => ['x', x]), ['expiration', String(now + AUTH_SECONDS)]],
    content: verb === 'upload' ? 'Upload blob' : 'Delete blob',
  }
}

/**
 * Authorization の値。base64 で読むサーバーにも、base64url（BUD-11、埋めなし）で読むサーバーにも通るように、
 * 2つの書き方で同じ文字になる JSON にする（ASCII だけ、`>` `?` `~` は \u で書く、長さは空白で3の倍数に）。
 */
export function authorization(signed: Event): string {
  const json = JSON.stringify(signed).replace(/[^\x20-\x7d]|[>?]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  return `Nostr ${btoa(json.padEnd(Math.ceil(json.length / 3) * 3))}`
}

/** 公開した写真の URL（BUD-01：`/<sha256>` に、種類の拡張子を付けてもよい）。 */
export const blobUrl = (server: string, x: string, type: string) => `${server}/${x}.${type === 'image/png' ? 'png' : 'jpg'}`

/** 送るファイルと、その認証。 */
export interface Outgoing {
  bytes: Uint8Array
  x: string
  type: string
  auth: string
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store' })
  } catch {
    // fetch が断られた：電波がないか、サーバーの返事をブラウザが断った（CORS など。理由はページから見えない）
    throw new UploadError('network', new URL(url).host)
  }
}

/** 1つのサーバーに送る（PUT /upload）。返事の sha256 が送ったものと合えば成功。 */
async function putBlob(server: string, { bytes, x, type, auth }: Outgoing): Promise<void> {
  const res = await request(`${server}/upload`, {
    method: 'PUT',
    // 見出しは Authorization と Content-Type だけ（「ポスト」と同じ。ほかの見出しは CORS で断るサーバーがある）
    headers: { Authorization: auth, 'Content-Type': type },
    body: bytes as BodyInit,
  })
  if (!res.ok) throw new UploadError(REASON[res.status] ?? 'failed')
  let body: { sha256?: unknown } | null = null
  try {
    body = await res.json()
  } catch {
    body = null
  }
  if (body?.sha256 !== x) throw new UploadError('failed')
}

/** 並びの先頭から送り、すべてを受け付けたサーバーを返す。どこも受け付けなければ最後の理由。 */
export async function upload(servers: string[], files: Outgoing[]): Promise<string> {
  let last = new UploadError('failed')
  // やりとりできなかったサーバーは、最後の1つだけでなく、すべて名前を出す
  const unreachable: string[] = []
  const order = [...servers.filter((s) => !down.has(s)), ...servers.filter((s) => down.has(s))]
  for (const s of order) {
    try {
      for (const f of files) await putBlob(s, f)
      down.delete(s)
      return s
    } catch (e) {
      last = e instanceof UploadError ? e : new UploadError('failed')
      if (last.code === 'network') down.add(s)
      if (last.code === 'network' && last.server) unreachable.push(last.server)
    }
  }
  if (last.code === 'network' && unreachable.length > 1) throw new UploadError('network', [...new Set(unreachable)].join('、'))
  throw last
}

/** 取りに行く（GET /<sha256>）。バイト列の SHA-256 が名前と合うものだけ受け取る。 */
export async function fetchBlob(servers: string[], x: string, signal?: AbortSignal): Promise<Uint8Array> {
  if (!/^[0-9a-f]{64}$/.test(x)) throw new Error('bad hash')
  for (const s of servers) {
    const base = serverUrl(s)
    if (!base) continue
    try {
      const res = await fetch(`${base}/${x}`, { referrerPolicy: 'no-referrer', credentials: 'omit', signal })
      if (!res.ok) continue
      const len = Number(res.headers.get('content-length') ?? 0)
      if (len > MAX_BYTES) continue
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length > MAX_BYTES) continue
      if ((await sha256Hex(bytes)) === x) return bytes
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') throw e
    }
  }
  throw new Error('not found')
}

/** サーバーから消す（DELETE /<sha256>）。消せなくても、記録はもう残らないので失敗にしない。 */
export async function deleteBlob(servers: string[], x: string, auth: string): Promise<void> {
  await Promise.allSettled(
    servers.map((s) => request(`${s}/${x}`, { method: 'DELETE', headers: { Authorization: auth } })),
  )
}

const TEXT: Record<UploadCode, string> = {
  auth: '写真のサーバーが署名を受け付けませんでした。もう一度お試しください。',
  payment: '写真のサーバーが支払いを求めています。写真を追加できませんでした。',
  refused: '写真のサーバーが、この写真を受け付けませんでした。',
  size: '写真が大きすぎて、追加できませんでした。',
  busy: '写真のサーバーが混み合っています。少し待ってから、もう一度お試しください。',
  type: '写真のサーバーが、この形式の写真を受け付けませんでした。',
  network: '写真を送れませんでした。電波を確かめて、もう一度お試しください。',
  failed: '写真を追加できませんでした。もう一度お試しください。',
}

export function uploadErrorText(e: unknown, online = typeof navigator === 'undefined' || navigator.onLine): string {
  if (!(e instanceof UploadError)) return TEXT.failed
  // つながっているのに断られたときは、電波ではなく、そのサーバーとのやりとり
  if (e.code === 'network' && online && e.server) return `写真のサーバー（${e.server}）とやりとりできませんでした。`
  return TEXT[e.code]
}
