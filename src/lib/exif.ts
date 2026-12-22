// 撮った日時だけを、元の JPEG の EXIF から読む（flow.upload）。
// 位置情報など、ほかの項目は読まない。描き直すので、送るファイルには EXIF が残らない。

const TAG_EXIF_IFD = 0x8769
const TAG_DATETIME = 0x0132
const TAG_DATETIME_ORIGINAL = 0x9003
const TAG_OFFSET_ORIGINAL = 0x9011

/** EXIF の日時（"2026:12:22 14:05:09"、時差 "+09:00"）を UNIX 秒に。読めなければ null。 */
export function exifDate(datetime: string, offset?: string | null): number | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(datetime.trim())
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number) as [number, number, number, number, number, number]
  if (y < 1900 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return null
  const o = offset ? /^([+-])(\d{2}):(\d{2})$/.exec(offset.trim()) : null
  if (o) {
    const sign = o[1] === '-' ? -1 : 1
    const off = sign * (Number(o[2]) * 60 + Number(o[3]))
    return Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000) - off * 60
  }
  // 時差が書かれていなければ、この端末の時刻として読む
  return Math.floor(new Date(y, mo - 1, d, h, mi, s).getTime() / 1000)
}

/** JPEG のバイト列から、撮った日時（UNIX 秒）を取り出す。なければ null。 */
export function takenAt(buf: ArrayBuffer): number | null {
  const v = new DataView(buf)
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null
  let p = 2
  while (p + 4 <= v.byteLength) {
    if (v.getUint8(p) !== 0xff) return null
    const marker = v.getUint8(p + 1)
    if (marker === 0xda || marker === 0xd9) return null
    const len = v.getUint16(p + 2)
    if (len < 2) return null
    if (marker === 0xe1 && p + 10 <= v.byteLength && v.getUint32(p + 4) === 0x45786966 /* Exif */) {
      try {
        return readTiff(v, p + 10, Math.min(v.byteLength, p + 2 + len))
      } catch {
        return null
      }
    }
    p += 2 + len
  }
  return null
}

function readTiff(v: DataView, start: number, end: number): number | null {
  const order = v.getUint16(start)
  const le = order === 0x4949
  if (!le && order !== 0x4d4d) return null
  const u16 = (o: number) => v.getUint16(o, le)
  const u32 = (o: number) => v.getUint32(o, le)
  if (u16(start + 2) !== 42) return null

  const ascii = (entry: number): string | null => {
    const type = u16(entry + 2)
    const count = u32(entry + 4)
    if (type !== 2 || count === 0 || count > 64) return null
    const at = count <= 4 ? entry + 8 : start + u32(entry + 8)
    if (at < start || at + count > end) return null
    let s = ''
    for (let i = 0; i < count; i++) {
      const c = v.getUint8(at + i)
      if (c === 0) break
      s += String.fromCharCode(c)
    }
    return s
  }

  const readIfd = (offset: number) => {
    const at = start + offset
    if (at < start || at + 2 > end) return new Map<number, number>()
    const n = u16(at)
    const out = new Map<number, number>()
    for (let i = 0; i < n && i < 512; i++) {
      const entry = at + 2 + i * 12
      if (entry + 12 > end) break
      out.set(u16(entry), entry)
    }
    return out
  }

  const ifd0 = readIfd(u32(start + 4))
  let original: string | null = null
  let offset: string | null = null
  const exifPtr = ifd0.get(TAG_EXIF_IFD)
  if (exifPtr !== undefined) {
    const exif = readIfd(u32(exifPtr + 8))
    const d = exif.get(TAG_DATETIME_ORIGINAL)
    if (d !== undefined) original = ascii(d)
    const o = exif.get(TAG_OFFSET_ORIGINAL)
    if (o !== undefined) offset = ascii(o)
  }
  if (!original) {
    const d = ifd0.get(TAG_DATETIME)
    if (d !== undefined) original = ascii(d)
  }
  return original ? exifDate(original, offset) : null
}
