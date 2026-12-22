import { describe, expect, it } from 'vitest'
import { fromB64, open, seal, sha256Hex, toB64 } from '../src/lib/crypto'

describe('写真のファイルの暗号化', () => {
  it('暗号化して、同じ鍵で戻せる。名前は暗号化したものの SHA-256', async () => {
    const plain = new TextEncoder().encode('写真のバイト列')
    const s = await seal(plain)
    expect(s.x).toBe(await sha256Hex(s.bytes))
    expect(new TextDecoder().decode(await open(s.bytes, s.key, s.iv))).toBe('写真のバイト列')
  })
  it('毎回ちがう鍵と nonce', async () => {
    const plain = new Uint8Array([1, 2, 3])
    const a = await seal(plain)
    const b = await seal(plain)
    expect(a.key).not.toBe(b.key)
    expect(a.iv).not.toBe(b.iv)
    expect(a.x).not.toBe(b.x)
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
