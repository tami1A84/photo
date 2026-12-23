// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

let calls = 0
vi.mock('../src/lib/keys', () => ({
  currentPubkey: () => 'a'.repeat(64),
  keys: {
    nip44Encrypt: () => (calls++, new Promise((r) => setTimeout(() => r('x'), 20))),
    nip44Decrypt: async () => 'plain',
  },
}))

describe('パスキーの確認', () => {
  it('進んでいる確認があれば、2つ目を出さない', async () => {
    const { unlock, selfDecrypt } = await import('../src/lib/unlock')
    const a = unlock()
    const b = unlock()
    expect(a).toBe(b)
    await a
    expect(calls).toBe(1)
    // 鍵がキャッシュにある間は、確認を出さずに開く
    expect(await selfDecrypt('p')).toBe('plain')
    expect(calls).toBe(1)
  })
})
