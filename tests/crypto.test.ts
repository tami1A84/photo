import { describe, expect, it } from 'vitest'
import { fromB64, open, sha256Hex } from '../src/lib/crypto'

const toB64 = (b: Uint8Array) => btoa(b.reduce((s, x) => s + String.fromCharCode(x), ''))
/** 前の「写真」が送っていた形 */
async function seal(plain: Uint8Array) {
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt'])
  const bytes = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain as BufferSource))
  return { bytes, x: await sha256Hex(bytes), key: toB64(raw), iv: toB64(iv) }
}

describe('前の暗号化した写真のファイル', () => {
  it('同じ鍵で開ける。名前は暗号化したものの SHA-256', async () => {
    const plain = new TextEncoder().encode('写真のバイト列')
    const s = await seal(plain)
    expect(s.x).toBe(await sha256Hex(s.bytes))
    expect(new TextDecoder().decode(await open(s.bytes, s.key, s.iv))).toBe('写真のバイト列')
  })
  it('書き換えられたもの、ちがう鍵では開けない', async () => {
    const s = await seal(new Uint8Array([9, 9, 9, 9]))
    const broken = s.bytes.slice()
    broken[0] = broken[0]! ^ 1
    await expect(open(broken, s.key, s.iv)).rejects.toThrow()
    const other = await seal(new Uint8Array([1]))
    await expect(open(s.bytes, other.key, s.iv)).rejects.toThrow()
  })
  it('base64 の行き来', () => {
    const bytes = new Uint8Array(70000).map((_, i) => i % 256)
    expect(fromB64(toB64(bytes))).toEqual(bytes)
  })
})
