// 鍵を使える状態にする（flow.signin）。Safari では、パスキー（Face ID）はボタンを押した処理の中でしか開けない。
// そこで、押した処理の中で unlock() を同期に呼び、SDK のキャッシュ（60秒）に鍵を入れてから、署名や復号を続ける。
// 押す前に鍵が要ったときは、次に画面に触れたとき（pointerup）にやり直す。

import { currentPubkey, keys } from './keys'
import { otherPubkey } from './signer'

let unlocking: Promise<void> | null = null
let running: Promise<void> | null = null

/** 押した処理の中で呼ぶ。Face ID の確認を1回出し、キャッシュに鍵を入れる。 */
export function unlock(): Promise<void> {
  const me = currentPubkey()
  if (!me) return Promise.reject(new Error('no key'))
  if (otherPubkey()) return Promise.resolve()
  // 進んでいる確認があれば、それを待つ（Safari は2つ目の確認で1つ目を取り消してしまう）
  if (running) return running
  running = keys.nip44Encrypt(me, 'unlock').then(() => markWarm())
  const current = running
  void current.catch(() => {}).then(() => {
    if (running === current) running = null
  })
  const done = current.catch(() => {})
  unlocking = done
  void done.then(() => {
    if (unlocking === done) unlocking = null
  })
  return current
}

/** Face ID の確認が進んでいるあいだは、その終わりを待つ（WebAuthn は一度に一つしか開けない）。 */
export async function settled(): Promise<void> {
  if (unlocking) await unlocking
}

/**
 * 鍵を使う前に呼ぶ。キャッシュにありそうならそのまま、なければ unlock() を通す。
 * パスキーの確認は、いつも unlock() の1か所からだけ出す（重なると Safari が先の確認を取り消すため）。
 */
export async function ensureKey(): Promise<void> {
  await settled()
  if (!isWarm()) await unlock()
}

export async function selfEncrypt(text: string): Promise<string> {
  await ensureKey()
  const me = currentPubkey()
  if (!me) throw new Error('no key')
  const out = await keys.nip44Encrypt(me, text)
  markWarm()
  return out
}

export async function selfDecrypt(payload: string): Promise<string> {
  await ensureKey()
  const me = currentPubkey()
  if (!me) throw new Error('no key')
  const out = await keys.nip44Decrypt(me, payload)
  markWarm()
  return out
}

/** 鍵が要る処理を、触れるまで待ってやり直すための入り口。 */
export function onNextTouch(fn: () => void) {
  window.addEventListener(
    'pointerup',
    () => {
      void unlock().catch(() => {})
      fn()
    },
    { once: true },
  )
}

// 鍵がキャッシュにある見込みの間（SDK のキャッシュは60秒。少し短く見る）
let warmUntil = 0
export function markWarm() {
  warmUntil = Date.now() + 50_000
}
/** 隠した入り口（signer.ts）から入っているときは、先に開けておく鍵がない。頼むたびに、拡張機能か署名アプリが確かめる。 */
export function isWarm(): boolean {
  return !!otherPubkey() || Date.now() < warmUntil
}
