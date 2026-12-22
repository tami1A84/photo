// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { passkeyHostAllowed, rpIdFor } from '../src/lib/keys'

describe('パスキーの場所', () => {
  it('*.atwig.xyz では家族で共通の atwig.xyz', () => {
    expect(rpIdFor('photo.atwig.xyz')).toBe('atwig.xyz')
    expect(rpIdFor('contact.atwig.xyz')).toBe('atwig.xyz')
    expect(rpIdFor('evilatwig.xyz')).toBe('evilatwig.xyz')
    expect(rpIdFor('localhost')).toBe('localhost')
  })
  it('パスキーを作れるのは photo.atwig.xyz と localhost', () => {
    expect(passkeyHostAllowed('photo.atwig.xyz')).toBe(true)
    expect(passkeyHostAllowed('localhost')).toBe(true)
    expect(passkeyHostAllowed('www.atwig.xyz')).toBe(false)
    expect(passkeyHostAllowed('photo-xyz.vercel.app')).toBe(false)
  })
})
