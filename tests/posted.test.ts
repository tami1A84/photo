import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { deletedNotes, imageUrlsIn, parsePosted, photosOfPost } from '../src/lib/posted'
import { parsePhoto } from '../src/lib/records'

const sk = generateSecretKey()
const me = getPublicKey(sk)
const other = getPublicKey(generateSecretKey())
const post = (kind: number, content: string, tags: string[][] = [], key = sk) =>
  finalizeEvent({ kind, content, tags, created_at: 1_700_000_000 }, key)

describe('Nostr に投稿した写真', () => {
  it('「ポスト」の形：本文の写真の URL', () => {
    const e = post(1, '夕焼け\nhttps://blossoml3001.site/abc.jpg。\nhttps://example.com/page')
    const got = photosOfPost(e, me)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ url: 'https://blossoml3001.site/abc.jpg', type: 'image/jpeg', at: 1_700_000_000, note: e.id })
    expect(got[0]!.id).toMatch(/^[0-9a-f]{32}$/)
  })

  it('kind:1 の imeta（大きさと種類）と本文の同じ URL は1枚', () => {
    const url = 'https://nostr.build/i/x.webp'
    const e = post(1, `見て ${url}`, [['imeta', `url ${url}`, 'm image/webp', 'dim 1200x800', 'thumb https://nostr.build/thumb/x.webp']])
    const got = photosOfPost(e, me)
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ url, type: 'image/webp', w: 1200, h: 800, thumb: 'https://nostr.build/thumb/x.webp' })
  })

  it('kind:20（NIP-68）の imeta。動画や http は使わない', () => {
    const e = post(20, '海', [
      ['title', '海'],
      ['imeta', 'url https://cdn.example/a', 'm image/jpeg'],
      ['imeta', 'url https://cdn.example/v.mp4', 'm video/mp4'],
      ['imeta', 'url http://cdn.example/b.jpg'],
    ])
    const got = photosOfPost(e, me)
    expect(got.map((p) => p.url)).toEqual(['https://cdn.example/a'])
    expect(new Set(got.map((p) => p.id)).size).toBe(got.length)
  })

  it('ほかの人の投稿、注意書きのある投稿、ほかの種類は使わない', () => {
    expect(photosOfPost(post(1, 'https://x.example/a.png', [], generateSecretKey()), me)).toEqual([])
    expect(photosOfPost(post(1, 'https://x.example/a.png'), other)).toEqual([])
    expect(photosOfPost(post(1, 'https://x.example/a.png', [['content-warning', '']]), me)).toEqual([])
    expect(photosOfPost(post(6, 'https://x.example/a.png'), me)).toEqual([])
  })

  it('本文の URL：ユーザー名入りや写真でないものは使わない', () => {
    expect(imageUrlsIn('https://u:p@x.example/a.jpg https://x.example/a.jpg?w=100 https://x.example/a.html')).toEqual([
      'https://x.example/a.jpg?w=100',
    ])
  })

  it('消した投稿（自分の kind:5）', () => {
    const target = post(1, 'https://x.example/a.png')
    const del = post(5, '', [['e', target.id]])
    const theirs = post(5, '', [['e', 'f'.repeat(64)]], generateSecretKey())
    expect([...deletedNotes([del, theirs], me)]).toEqual([target.id])
  })

  it('端末に保存したものを読み直す', () => {
    const [p] = photosOfPost(post(1, 'https://x.example/a.gif'), me)
    expect(parsePosted(JSON.parse(JSON.stringify(p)))).toEqual(p)
    expect(parsePosted({ ...p, url: 'javascript:alert(1)' })).toBeNull()
    expect(parsePosted({ ...p, id: 'short' })).toBeNull()
  })

  it('暗号化した記録からは、投稿した写真の URL を読まない', () => {
    const ref = { x: 'a'.repeat(64), size: 10, key: 'k', iv: 'i', type: 'image/jpeg', w: 1, h: 1 }
    const plain = JSON.stringify({ full: ref, thumb: ref, servers: ['https://blossoml3001.site'], taken: 1, added: 1, src: 'https://evil.example/x.jpg' })
    expect(parsePhoto(plain)?.src).toBeUndefined()
  })
})
