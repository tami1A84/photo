// @vitest-environment happy-dom
// ブロックした人（@twig のアプリで共通の一覧）の、参加の知らせとアルバムの写真は出さない（pattern.collections、pattern.album）。
import { beforeEach, describe, expect, it } from 'vitest'
import { albumItems, invitesCount, shownInvites, start, state, type Album, type SharedItem } from '../src/lib/store'
import type { Invite } from '../src/lib/album'

const me = '1'.repeat(64)
const blocked = '2'.repeat(64)
const friend = '3'.repeat(64)

const item = (author: string) => ({ scope: 'al', id: author, coord: author, author, photo: { added: 1, taken: 1 }, at: 1 }) as SharedItem

beforeEach(async () => {
  localStorage.setItem(`photo:blocks:${me}`, JSON.stringify({ id: 'x', at: 1, open: [], sealed: 's', read: 's', hidden: [blocked] }))
  await start(me)
  state.invites.clear()
})

describe('ブロックした人', () => {
  it('参加の知らせに出さず、数にも入れない。消しはしない', () => {
    for (const owner of [blocked, friend]) state.invites.set(owner, { album: owner, owner, name: 'x', sk: '', at: 1 } as Invite)
    expect(shownInvites().map((i) => i.owner)).toEqual([friend])
    expect(invitesCount()).toBe(1)
    expect(state.invites.size).toBe(2)
  })
  it('アルバムの写真に出さない', () => {
    const album = {
      pk: 'al', owner: friend, checked: true, def: { name: 'x', members: [me, blocked], hidden: [] },
      items: new Map([me, blocked, friend].map((p) => [p, item(p)])),
    } as unknown as Album
    expect(albumItems(album).map((i) => i.author).sort()).toEqual([me, friend])
  })
})
