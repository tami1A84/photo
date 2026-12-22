import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey } from 'nostr-tools/pure'
import { v2 as nip44 } from 'nostr-tools/nip44'
import { albumKeys, newAlbum, openForAlbum, sealForAlbum, unwrapInvite, wrapInvite, type Signer } from '../src/lib/album'

function localSigner(sk: Uint8Array): Signer {
  return {
    nip44Encrypt: async (peer, text) => nip44.encrypt(text, nip44.utils.getConversationKey(sk, peer)),
    nip44Decrypt: async (peer, text) => nip44.decrypt(text, nip44.utils.getConversationKey(sk, peer)),
    signEvent: async (e) => finalizeEvent({ kind: e.kind, content: e.content, tags: e.tags, created_at: e.created_at }, sk),
  }
}

describe('共有アルバム', () => {
  it('アルバムの鍵を知る人だけが中身を開ける', () => {
    const a = newAlbum()
    const payload = sealForAlbum(a, '{"name":"旅行"}')
    expect(openForAlbum(albumKeys(a.sk), payload)).toBe('{"name":"旅行"}')
    expect(() => openForAlbum(newAlbum(), payload)).toThrow()
  })

  it('参加の知らせを包んで、相手だけが開ける', async () => {
    const ownerSk = generateSecretKey()
    const owner = getPublicKey(ownerSk)
    const memberSk = generateSecretKey()
    const member = getPublicKey(memberSk)
    const a = newAlbum()
    const wrap = await wrapInvite(localSigner(ownerSk), owner, a, '旅行', member)
    expect(wrap.kind).toBe(1059)
    expect(wrap.tags).toEqual([
      ['p', member],
      ['k', '30078'],
    ])
    expect(wrap.content).not.toContain(a.sk)
    const inv = await unwrapInvite(localSigner(memberSk), wrap, member)
    expect(inv).toMatchObject({ album: a.pk, sk: a.sk, owner, name: '旅行' })
    // ほかの人には開けない
    const otherSk = generateSecretKey()
    expect(await unwrapInvite(localSigner(otherSk), wrap, getPublicKey(otherSk))).toBeNull()
  })

  it('k タグのない包み（DM）には触れない', async () => {
    const ownerSk = generateSecretKey()
    const memberSk = generateSecretKey()
    const member = getPublicKey(memberSk)
    const wrap = await wrapInvite(localSigner(ownerSk), getPublicKey(ownerSk), newAlbum(), 'x', member)
    const dm = finalizeEvent({ kind: 1059, content: wrap.content, tags: [['p', member]], created_at: wrap.created_at }, generateSecretKey())
    let opened = false
    const spy: Signer = { ...localSigner(memberSk), nip44Decrypt: async () => ((opened = true), '') }
    expect(await unwrapInvite(spy, dm, member)).toBeNull()
    expect(opened).toBe(false)
  })

  it('持ち主を名乗っても、seal の作者と違えば受け取らない', async () => {
    const realSk = generateSecretKey()
    const real = getPublicKey(realSk)
    const memberSk = generateSecretKey()
    const member = getPublicKey(memberSk)
    const liar = getPublicKey(generateSecretKey())
    await expect(wrapInvite(localSigner(realSk), liar, newAlbum(), 'x', member)).rejects.toThrow()
    // 手で作った偽の知らせ：中身の owner は別の人、seal は本当の作者
    const a = newAlbum()
    const base = { pubkey: real, created_at: 1, kind: 30078, tags: [['d', `photo.atwig.xyz:invite:${a.pk}`], ['p', member]], content: JSON.stringify({ sk: a.sk, owner: liar, name: 'x' }) }
    const rumor = { ...base, id: getEventHash(base) }
    const seal = finalizeEvent({ kind: 13, created_at: 1, tags: [], content: nip44.encrypt(JSON.stringify(rumor), nip44.utils.getConversationKey(realSk, member)) }, realSk)
    const eph = generateSecretKey()
    const wrap = finalizeEvent({ kind: 1059, created_at: 1, tags: [['p', member], ['k', '30078']], content: nip44.encrypt(JSON.stringify(seal), nip44.utils.getConversationKey(eph, member)) }, eph)
    expect(await unwrapInvite(localSigner(memberSk), wrap, member)).toBeNull()
  })
})
