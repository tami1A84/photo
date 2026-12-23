// 人の情報を読む：プロフィール（kind:0）、関係リスト（kind:10002）、受信用のリレー（kind:10050）、連絡先（kind:3）。
// 受け取ったイベントは、使う前に形・署名・作者・種類を確かめる（foundation.family）。

import type { Event } from 'nostr-tools'
import { verifyEvent } from 'nostr-tools/pure'
import { httpsOnly, relayUrl, type ProfileLike } from './format'
import { newer } from './records'

const HEX64 = /^[0-9a-f]{64}$/

export interface Profile extends ProfileLike {
  picture?: string
}
const uniq = <T,>(xs: T[]) => [...new Set(xs)]

export function isValid(e: Event): boolean {
  return (
    !!e &&
    typeof e.id === 'string' &&
    HEX64.test(e.pubkey) &&
    typeof e.kind === 'number' &&
    Array.isArray(e.tags) &&
    typeof e.content === 'string' &&
    verifyEvent(e)
  )
}

/** 作者と種類が合うもののうち、いちばん新しいもの。署名を確かめる。 */
export function newestOf(events: Event[], pubkey: string, kind: number): Event | null {
  let best: Event | null = null
  for (const e of events) if (e.pubkey === pubkey && e.kind === kind && (!best || newer(e, best)) && isValid(e)) best = e
  return best
}

export function relayList(e: Event | null): { read: string[]; write: string[] } {
  const read: string[] = []
  const write: string[] = []
  for (const t of e?.tags ?? []) {
    if (t[0] !== 'r') continue
    const url = relayUrl(t[1])
    if (!url) continue
    if (t[2] !== 'write') read.push(url)
    if (t[2] !== 'read') write.push(url)
  }
  return { read: uniq(read).slice(0, 10), write: uniq(write).slice(0, 10) }
}

export function inboxOf(e: Event | null): string[] {
  const out: string[] = []
  for (const t of e?.tags ?? []) {
    if (t[0] !== 'relay') continue
    const url = relayUrl(t[1])
    if (url && !out.includes(url)) out.push(url)
  }
  return out.slice(0, 3)
}

/** プロフィール。写真の URL は https だけ（表示してよい人だけに使う：mayLoadPicture）。 */
export function profileOf(e: Event | null): Profile | null {
  if (!e) return null
  try {
    const v = JSON.parse(e.content)
    if (!v || typeof v !== 'object') return null
    const s = (x: unknown) => (typeof x === 'string' && x.length <= 1000 ? x : undefined)
    return { name: s(v.name), display_name: s(v.display_name), nip05: s(v.nip05), picture: httpsOnly(v.picture) ?? undefined }
  } catch {
    return null
  }
}

export function contactsOf(e: Event | null): string[] {
  return uniq((e?.tags ?? []).filter((t) => t[0] === 'p' && HEX64.test(t[1] ?? '')).map((t) => t[1]!)).slice(0, 2000)
}
