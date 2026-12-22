import { describe, expect, it } from 'vitest'
import { exifDate, takenAt } from '../src/lib/exif'

/** IFD0 に ExifIFD への参照、ExifIFD に DateTimeOriginal と OffsetTimeOriginal を持つ、小さな JPEG。 */
function jpegWithExif(datetime: string, offset: string | null, le = false): ArrayBuffer {
  const tiff: number[] = []
  const u16 = (n: number) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255])
  const u32 = (n: number) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24] : [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255])
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0)).concat([0])
  const dt = ascii(datetime)
  const off = offset ? ascii(offset) : []
  const exifEntries = offset ? 2 : 1
  // 並び：header(8) | IFD0(2+12+4) | ExifIFD(2+12*n+4) | datetime | offset
  const ifd0At = 8
  const exifAt = ifd0At + 2 + 12 + 4
  const dtAt = exifAt + 2 + 12 * exifEntries + 4
  const offAt = dtAt + dt.length
  tiff.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At))
  tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifAt), ...u32(0))
  tiff.push(...u16(exifEntries), ...u16(0x9003), ...u16(2), ...u32(dt.length), ...u32(dtAt))
  if (offset) tiff.push(...u16(0x9011), ...u16(2), ...u32(off.length), ...u32(offAt))
  tiff.push(...u32(0), ...dt, ...off)
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  const len = app1.length + 2
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...app1, 0xff, 0xd9]).buffer
}

describe('撮った日時（EXIF）', () => {
  it('時差つき', () => {
    expect(takenAt(jpegWithExif('2026:12:22 14:05:09', '+09:00'))).toBe(Date.UTC(2026, 11, 22, 5, 5, 9) / 1000)
  })
  it('リトルエンディアンでも読める', () => {
    expect(takenAt(jpegWithExif('2026:01:02 03:04:05', '-05:00', true))).toBe(Date.UTC(2026, 0, 2, 8, 4, 5) / 1000)
  })
  it('時差がなければ端末の時刻', () => {
    expect(takenAt(jpegWithExif('2026:12:22 14:05:09', null))).toBe(new Date(2026, 11, 22, 14, 5, 9).getTime() / 1000)
  })
  it('JPEG でない・壊れた日時は null', () => {
    expect(takenAt(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull()
    expect(exifDate('0000:00:00 00:00:00')).toBeNull()
    expect(exifDate('きのう')).toBeNull()
  })
})
