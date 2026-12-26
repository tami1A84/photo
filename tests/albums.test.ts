import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import type { EventTemplate } from 'nostr-tools'
import {
  albumRemovalTemplate,
  albumTemplate,
  favoriteTemplate,
  FILE_META,
  joinTemplate,
  parseAlbum,
  parsePublicPhoto,
  photoTemplate,
  removalTemplate,
  shelfOf,
} from '../src/lib/albums'

class Person {
  sk = generateSecretKey()
  pk = getPublicKey(this.sk)
  sign = (t: EventTemplate) => finalizeEvent(t, this.sk)
}
const me = new Person(), yui = new Person(), ken = new Person(), stranger = new Person()
const T = 1_700_000_000
const file = (n: string) => ({ url: `https://s.example/${n.repeat(64)}.jpg`, x: n.repeat(64), type: 'image/jpeg', size: 9, w: 40, h: 30, thumb: `https://s.example/${'0'.repeat(64)}.jpg` })

/** 「招待状」が書く形そのもの（src/lib/invite.ts、src/lib/extras.ts） */
const invitation = (host: Person, people: Person[], album = true, at = T) =>
  host.sign({
    kind: 31923,
    created_at: at,
    content: '',
    tags: [['d', 'party'], ['title', '忘年会'], ['start', '1700100000'], ...people.map((p) => ['p', p.pk]), ['L', 'xyz.atwig.invitation'], ['l', 'paper', 'xyz.atwig.invitation'], ...(album ? [['l', 'album', 'xyz.atwig.invitation']] : [])],
  })
const invitationPhoto = (who: Person, coord: string, n: string, at = T) =>
  who.sign({ kind: 1063, created_at: at, content: '', tags: [['url', `https://s.example/${n.repeat(64)}.jpg`], ['m', 'image/jpeg'], ['x', n.repeat(64)], ['size', '9'], ['a', coord], ['alt', '招待状のアルバムの写真']] })
const rsvp = (who: Person, coord: string, status: string, at = T) => who.sign({ kind: 31925, created_at: at, content: '', tags: [['d', 'r'], ['a', coord], ['status', status]] })

describe('招待状のアルバム', () => {
  const ev = invitation(me, [yui])
  const coord = `31923:${me.pk}:party`

  it('主催者には、作っただけで出る。どちらのアプリの写真も並ぶ', () => {
    const s = shelfOf([ev, invitationPhoto(yui, coord, 'a', T + 1), me.sign(photoTemplate(file('b'), coord, T + 2))], me.pk)
    expect(s.albums).toHaveLength(1)
    expect(s.albums[0]).toMatchObject({ name: '忘年会', owner: me.pk, members: [yui.pk] })
    expect(s.albums[0]!.photos.map((p) => p.x[0])).toEqual(['a', 'b'])
    expect(s.library).toEqual([])
  })

  it('「写真」の書く写真は、「招待状」が読む形（url・m・x・a）を満たす', () => {
    const t = photoTemplate(file('b'), coord, T)
    expect(t.kind).toBe(1063)
    expect(t.tags).toEqual(expect.arrayContaining([['url', file('b').url], ['m', 'image/jpeg'], ['x', 'b'.repeat(64)], ['a', coord], ['dim', '40x30']]))
  })

  it('招かれた人には、参加・未定と答えると出る。不参加や、まだのときは出ない', () => {
    const seen = (events: Parameters<typeof shelfOf>[0]) => shelfOf(events, yui.pk).albums.length
    expect(seen([ev])).toBe(0)
    expect(seen([ev, rsvp(yui, coord, 'accepted')])).toBe(1)
    expect(seen([ev, rsvp(yui, coord, 'tentative')])).toBe(1)
    expect(seen([ev, rsvp(yui, coord, 'accepted'), rsvp(yui, coord, 'declined', T + 5)])).toBe(0)
    expect(shelfOf([ev], yui.pk).invites).toEqual([])
  })

  it('招いていなくても、答えた人の写真は出す。答えていない知らない人の写真は出さない', () => {
    const photos = [invitationPhoto(ken, coord, 'c'), invitationPhoto(stranger, coord, 'd')]
    const a = shelfOf([ev, rsvp(ken, coord, 'declined'), ...photos], me.pk).albums[0]!
    expect(a.guests).toEqual([ken.pk])
    expect(a.photos.map((p) => p.x[0])).toEqual(['c'])
  })

  it('アルバムをやめた新しい版、消した招待状は出さない', () => {
    expect(shelfOf([ev, invitation(me, [yui], false, T + 1)], me.pk).albums).toEqual([])
    const del = me.sign({ kind: 5, created_at: T + 1, content: '', tags: [['a', coord], ['e', ev.id], ['k', '31923']] })
    expect(shelfOf([ev, del], me.pk).albums).toEqual([])
    const fake = yui.sign({ kind: 5, created_at: T + 1, content: '', tags: [['a', coord], ['e', ev.id]] })
    expect(shelfOf([ev, fake], me.pk).albums).toHaveLength(1)
  })
})

describe('「写真」で作るアルバム', () => {
  const ev = me.sign(albumTemplate('京都', [yui.pk, yui.pk], undefined, T))
  const a = parseAlbum(ev)!

  it('写真のセット（kind:30006）に、名前と人', () => {
    expect(ev.kind).toBe(30006)
    expect(a).toMatchObject({ name: '京都', owner: me.pk, members: [yui.pk] })
    expect(a.id).toMatch(/^naddr1[0-9a-z]+$/)
    // 目印のない写真のセット（ほかのアプリのもの）は、アルバムにしない
    expect(parseAlbum(me.sign({ kind: 30006, created_at: T, content: '', tags: [['d', 'x'], ['title', 'x']] }))).toBeNull()
  })

  it('招かれた人には参加の知らせ。参加すると出て、退出すると消える', () => {
    expect(shelfOf([ev], yui.pk)).toMatchObject({ albums: [], invites: [{ name: '京都' }] })
    const join = yui.sign(joinTemplate(a.coord, true, undefined, T))
    expect(shelfOf([ev, join], yui.pk)).toMatchObject({ albums: [{ name: '京都' }], invites: [] })
    const leave = yui.sign(joinTemplate(a.coord, false, join, T))
    expect(shelfOf([ev, join, leave], yui.pk)).toMatchObject({ albums: [], invites: [] })
    expect(shelfOf([ev], stranger.pk)).toMatchObject({ albums: [], invites: [] })
  })

  it('書き直しても、同じアルバム。残る人のタグと知らないタグは消さない', () => {
    const prev = me.sign({ ...ev, tags: [...ev.tags.map((t) => (t[0] === 'p' ? [...t, 'wss://r.example'] : t)), ['image', 'https://s.example/c.jpg']] })
    const next = me.sign(albumTemplate('京都の旅', [yui.pk, ken.pk], prev, T))
    expect(parseAlbum(next)).toMatchObject({ coord: a.coord, name: '京都の旅', members: [yui.pk, ken.pk] })
    expect(next.created_at).toBeGreaterThan(prev.created_at)
    expect(next.tags).toContainEqual(['p', yui.pk, 'wss://r.example'])
    expect(next.tags).toContainEqual(['image', 'https://s.example/c.jpg'])
    // 外した人の写真は出ない
    const photo = yui.sign(photoTemplate(file('a'), a.coord, T))
    expect(shelfOf([ev, photo], me.pk).albums[0]!.photos).toHaveLength(1)
    expect(shelfOf([ev, photo, me.sign(albumTemplate('京都', [], ev, T))], me.pk).albums[0]!.photos).toEqual([])
  })

  it('同じ写真は1枚。外した写真、消したアルバムは出さない', () => {
    const p = yui.sign(photoTemplate(file('a'), a.coord, T))
    const q = me.sign(photoTemplate(file('a'), a.coord, T + 1))
    const list = (extra: Parameters<typeof shelfOf>[0]) => shelfOf([ev, p, q, ...extra], me.pk).albums[0]?.photos.map((x) => x.id)
    expect(list([])).toEqual([q.id])
    expect(list([me.sign(removalTemplate([q.id], FILE_META, T + 2))])).toEqual([p.id])
    expect(list([me.sign(removalTemplate([p.id], FILE_META, T + 2))])).toEqual([q.id])
    expect(shelfOf([ev, me.sign(albumRemovalTemplate(a, T))], me.pk).albums).toEqual([])
  })
})

describe('ライブラリの写真', () => {
  it('アルバムに入っていない自分の写真だけ。お気に入りと削除', () => {
    const p = me.sign(photoTemplate(file('a'), null, T))
    const like = me.sign(favoriteTemplate(p.id, T))
    expect(like.tags.some((t) => t[0] === 'p')).toBe(false)
    const s = shelfOf([p, like, yui.sign(photoTemplate(file('b'), null, T))], me.pk)
    expect(s.library.map((x) => x.id)).toEqual([p.id])
    expect(s.favorites.get(p.id)).toEqual([like.id])
    expect(shelfOf([p, like, me.sign(removalTemplate([like.id], 7, T))], me.pk).favorites.size).toBe(0)
    expect(shelfOf([p, me.sign(removalTemplate([p.id], FILE_META, T))], me.pk).library).toEqual([])
  })
  it('https でないもの、写真でないものは使わない', () => {
    const t = photoTemplate(file('a'), null, T)
    const bad = (k: string, v: string) => parsePublicPhoto(me.sign({ ...t, tags: t.tags.map((x) => (x[0] === k ? [k, v] : x)) }))
    expect(bad('url', 'http://s.example/a.jpg')).toBeNull()
    expect(bad('url', 'javascript:alert(1)')).toBeNull()
    expect(bad('m', 'video/mp4')).toBeNull()
    expect(bad('x', 'zz')).toBeNull()
    expect(parsePublicPhoto(me.sign(t))).toMatchObject({ url: file('a').url, w: 40, h: 30, thumb: file('a').thumb, albums: [] })
  })
})
