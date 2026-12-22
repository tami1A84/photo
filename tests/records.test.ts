import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { checkEvent, dTag, parseAlbumDef, parseD, parsePhoto, recordTemplate, tombstoneTemplate, isDeleted } from '../src/lib/records'

const X = 'a'.repeat(64)
const ID = '0123456789abcdef0123456789abcdef'
const ref = { x: X, size: 10, key: 'k', iv: 'i', type: 'image/jpeg', w: 4032, h: 3024 }
const photo = { full: ref, thumb: { ...ref, w: 640, h: 480 }, servers: ['https://blossoml3001.site'], taken: 1, added: 2 }

describe('記録の形', () => {
  it('d タグの行き来', () => {
    for (const r of [
      { type: 'lib', id: ID },
      { type: 'key', album: X },
      { type: 'album', album: X },
      { type: 'shared', album: X, id: ID },
    ] as const)
      expect(parseD(dTag(r))).toEqual(r)
    expect(parseD('other.app:lib:' + ID)).toBeNull()
    expect(parseD('photo.atwig.xyz:lib:xyz')).toBeNull()
  })
  it('写真の中身を確かめる', () => {
    expect(parsePhoto(JSON.stringify(photo))).toEqual(photo)
    expect(parsePhoto(JSON.stringify({ ...photo, servers: ['http://insecure.example'] }))).toBeNull()
    expect(parsePhoto(JSON.stringify({ ...photo, full: { ...ref, x: 'nothex' } }))).toBeNull()
    expect(parsePhoto(JSON.stringify({ ...photo, full: { ...ref, type: 'text/html' } }))).toBeNull()
    expect(parsePhoto('{')).toBeNull()
  })
  it('アルバムの定義', () => {
    const d = parseAlbumDef(JSON.stringify({ name: '旅行', members: [X, X, 'bad'], hidden: [] }))
    expect(d).toEqual({ name: '旅行', members: [X], hidden: [] })
  })
  it('署名と d タグと p タグを確かめる', () => {
    const sk = generateSecretKey()
    const ok = finalizeEvent(recordTemplate({ type: 'shared', album: X, id: ID }, 'c'), sk)
    expect(checkEvent(ok)).toEqual({ type: 'shared', album: X, id: ID })
    const noP = finalizeEvent({ ...recordTemplate({ type: 'shared', album: X, id: ID }, 'c'), tags: [['d', dTag({ type: 'shared', album: X, id: ID })]] }, sk)
    expect(checkEvent(noP)).toBeNull()
    const forged = { ...JSON.parse(JSON.stringify(ok)), pubkey: getPublicKey(generateSecretKey()) }
    expect(checkEvent(forged)).toBeNull()
  })
  it('消した記録は中身が空', () => {
    const e = finalizeEvent(tombstoneTemplate({ type: 'lib', id: ID }), generateSecretKey())
    expect(isDeleted(e)).toBe(true)
    expect(checkEvent(e)).toEqual({ type: 'lib', id: ID })
  })
})
