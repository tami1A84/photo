import { describe, expect, it } from 'vitest'
import { generateSecretKey } from 'nostr-tools/pure'
import { v2 as nip44 } from 'nostr-tools/nip44'
import { albumKeys, openForAlbum } from '../src/lib/album'
import { toHex } from '../src/lib/crypto'

describe('前の暗号化した共有アルバム', () => {
  it('アルバムの鍵を知る人だけが中身を開ける', () => {
    const a = albumKeys(toHex(generateSecretKey()))
    const payload = nip44.encrypt('{"name":"旅行"}', a.ck)
    expect(openForAlbum(a, payload)).toBe('{"name":"旅行"}')
    expect(() => openForAlbum(albumKeys(toHex(generateSecretKey())), payload)).toThrow()
  })
})
