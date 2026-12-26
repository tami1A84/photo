// 前の、暗号化した共有アルバムを開く（flow.share）。2026-12-26 からは公開のアルバム（albums.ts）だけを作る。
// アルバムの中身は、アルバムの鍵どうしの NIP-44 の会話の鍵で暗号化してある。鍵は、自分宛てに暗号化した記録の中にある。

import { getPublicKey } from 'nostr-tools/pure'
import { v2 as nip44 } from 'nostr-tools/nip44'
import { fromHex } from './crypto'

export interface AlbumKeys {
  pk: string
  /** アルバムの中身の会話の鍵 */
  ck: Uint8Array
}

export function albumKeys(skHex: string): AlbumKeys {
  const sk = fromHex(skHex)
  const pk = getPublicKey(sk)
  return { pk, ck: nip44.utils.getConversationKey(sk, pk) }
}

export const openForAlbum = (a: AlbumKeys, payload: string) => nip44.decrypt(payload, a.ck)

export function isUserCancel(e: unknown): boolean {
  const name = (e as { name?: string })?.name
  return name === 'NotAllowedError' || name === 'AbortError'
}
