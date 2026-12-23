// @vitest-environment happy-dom
// 動画を作る流れ（コマの時刻、音のつなぎ、読めない写真、中止）。圧縮の部品は偽物にしている。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item } from '../src/lib/store'

const log = { video: [] as number[], audio: [] as { at: number; frames: number; last: number }[], finalized: 0, canceled: 0, aac: true }

vi.mock('mediabunny', () => ({
  canEncodeVideo: async () => true,
  canEncodeAudio: async () => log.aac,
  Mp4OutputFormat: class {},
  BufferTarget: class {
    buffer = new ArrayBuffer(8)
  },
  Output: class {
    target: unknown
    constructor(o: { target: unknown }) {
      this.target = o.target
    }
    addVideoTrack() {}
    addAudioTrack() {}
    async start() {}
    async finalize() {
      log.finalized++
    }
    async cancel() {
      log.canceled++
    }
  },
  CanvasSource: class {
    async add(at: number) {
      log.video.push(at)
    }
  },
  AudioSampleSource: class {
    async add(s: { timestamp: number; data: Float32Array }) {
      const frames = s.data.length / 2
      log.audio.push({ at: s.timestamp, frames, last: Math.abs(s.data[frames - 1]!) })
    }
  },
  AudioSample: class {
    constructor(init: object) {
      Object.assign(this, init)
    }
    close() {}
  },
}))

const item = (id: string) => ({ id }) as unknown as Item

beforeEach(() => {
  Object.assign(log, { video: [], audio: [], finalized: 0, canceled: 0, aac: true })
  const ctx = new Proxy({} as Record<string, unknown>, { get: (t, k: string) => t[k] ?? (() => {}), set: (t, k: string, v) => ((t[k] = v), true) })
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 3000
      naturalHeight = 4000
      onload?: () => void
      set src(_: string) {
        queueMicrotask(() => this.onload?.())
      }
    },
  )
})

async function make(over: Partial<Parameters<typeof import('../src/lib/video').makeMemoryVideo>[0]> = {}) {
  const { makeMemoryVideo } = await import('../src/lib/video')
  return makeMemoryVideo({
    items: [item('a'), item('bad'), item('b'), item('c')],
    year: 2026,
    portrait: true,
    music: true,
    load: async (i) => {
      if (i.id === 'bad') throw new Error('CORS')
      return new Blob(['x'])
    },
    onProgress: () => {},
    signal: new AbortController().signal,
    ...over,
  })
}

describe('動画を作る流れ', () => {
  it('読めない写真は飛ばし、1枚4秒。音はすき間なく、終わりで消える', async () => {
    const r = await make()
    expect(r.skipped).toBe(1)
    expect(r.silent).toBe(false)
    expect(r.file.type).toBe('video/mp4')
    expect(r.file.name).toBe('memory-2026.mp4')
    expect(log.video).toHaveLength(3 * 120)
    expect(log.video.at(-1)!).toBeCloseTo(12 - 1 / 30)
    expect(log.audio.map((a) => a.at)).toEqual([0, 4, 8])
    expect(log.audio.map((a) => a.frames)).toEqual([176400, 176400, 176400])
    expect(log.audio[2]!.last).toBeLessThan(0.001)
    expect(log.finalized).toBe(1)
  })

  it('音を作れない端末では音楽なし。音楽を消していれば、知らせない', async () => {
    log.aac = false
    expect((await make()).silent).toBe(true)
    expect(log.audio).toHaveLength(0)
    expect((await make({ music: false })).silent).toBe(false)
  })

  it('閉じたら中止する', async () => {
    const abort = new AbortController()
    await expect(make({ signal: abort.signal, onProgress: () => abort.abort() })).rejects.toThrow()
    expect(log.canceled).toBe(1)
    expect(log.finalized).toBe(0)
  })
})
