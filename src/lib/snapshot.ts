// 前回読んだ自分のまわりの情報（プロフィール、フォロー、リレー、名前）を端末に残し、開いてすぐ出す
// （@twig の共通部品。もとは tami1A84/-twig の shared/cache/）。
// 表示を速くするためだけに使い、書き込みの元にしない。鍵ごとに持ち、サインアウトで消す。
// 読み直しが失敗したり空だったりしたときは、呼ぶ側が前回の内容を残す。

export interface SavedProfile {
  name?: string
  display_name?: string
  nip05?: string
  picture?: string
}

export interface Snapshot {
  profile: SavedProfile | null
  follows: string[]
  /** 保存したフォローリスト（kind:3）の created_at。古い版で新しい版を消さない */
  followsAt: number
  read: string[]
  write: string[]
  names: [string, SavedProfile][]
}

const HEX64 = /^[0-9a-f]{64}$/
const MAX_FOLLOWS = 2000
const MAX_NAMES = 800

export const emptySnapshot = (): Snapshot => ({ profile: null, follows: [], followsAt: 0, read: [], write: [], names: [] })

function cleanProfile(v: unknown): SavedProfile | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const text = (x: unknown) => (typeof x === 'string' && x.length <= 1000 ? x : undefined)
  const picture = typeof o.picture === 'string' && o.picture.length <= 2048 && o.picture.startsWith('https://') ? o.picture : undefined
  return { name: text(o.name), display_name: text(o.display_name), nip05: text(o.nip05), picture }
}

const list = (v: unknown, ok: (s: string) => boolean, max: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ok(x)).slice(0, max) : []

/** 保存した文字列を読む。壊れているところは捨てる。 */
export function parseSnapshot(text: string | null): Snapshot {
  const out = emptySnapshot()
  let v: Record<string, unknown>
  try {
    v = JSON.parse(text ?? '') as Record<string, unknown>
  } catch {
    return out
  }
  if (!v || typeof v !== 'object') return out
  const relay = (s: string) => s.startsWith('wss://') && s.length <= 256
  out.profile = cleanProfile(v.profile)
  out.follows = list(v.follows, (s) => HEX64.test(s), MAX_FOLLOWS)
  out.followsAt = typeof v.followsAt === 'number' ? v.followsAt : 0
  out.read = list(v.read, relay, 10)
  out.write = list(v.write, relay, 10)
  for (const entry of Array.isArray(v.names) ? v.names.slice(0, MAX_NAMES) : []) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !HEX64.test(entry[0])) continue
    const p = cleanProfile(entry[1])
    if (p) out.names.push([entry[0], p])
  }
  return out
}

export function loadSnapshot(key: string): Snapshot {
  try {
    return parseSnapshot(localStorage.getItem(key))
  } catch {
    return emptySnapshot()
  }
}

export function saveSnapshot(key: string, s: Snapshot): void {
  const kept: Snapshot = { ...s, follows: s.follows.slice(0, MAX_FOLLOWS), names: s.names.slice(-MAX_NAMES) }
  try {
    localStorage.setItem(key, JSON.stringify(kept))
  } catch {
    /* いっぱいなら保存しない（次に読み直す） */
  }
}

export function forgetSnapshot(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    /* 消せなくても、次のサインインで上書きする */
  }
}
