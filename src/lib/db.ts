// 端末の保存（IndexedDB、鍵ごと）。表示を速くするためだけに使い、書き込みの元にしない（platform.safari）。
// 入れるもの：受け取った記録（復号した中身）と、並べるための写真（復号したもの）。サインアウトとこの端末から削除で消す。

const STORES = ['records', 'thumbs', 'meta'] as const
type StoreName = (typeof STORES)[number]

let dbp: Promise<IDBDatabase> | null = null
let dbName = ''

const nameFor = (pubkey: string) => `photo-${pubkey}`

export function openDb(pubkey: string): Promise<IDBDatabase> {
  if (dbp && dbName === nameFor(pubkey)) return dbp
  dbName = nameFor(pubkey)
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbp
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  if (!dbp) return Promise.reject(new Error('db not open'))
  return dbp.then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode)
        const req = fn(t.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      }),
  )
}

async function all(store: StoreName, rows: [string, unknown][]) {
  const db = await (dbp ?? Promise.reject(new Error('db not open')))
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite')
    t.oncomplete = () => resolve()
    t.onerror = t.onabort = () => reject(t.error)
    for (const [key, value] of rows) t.objectStore(store).put(value, key)
  })
}

export const db = {
  get: <T>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key)).catch(() => undefined),
  /** 保存できたら true */
  put: (store: StoreName, key: string, value: unknown) =>
    tx(store, 'readwrite', (s) => s.put(value, key)).then(
      () => true,
      () => false,
    ),
  /** 全部を一度に書く（一つでも書けなければ、どれも書かない） */
  putAll: (store: StoreName, rows: [string, unknown][]) => all(store, rows).catch(() => {}),
  del: (store: StoreName, key: string) => tx(store, 'readwrite', (s) => s.delete(key)).catch(() => undefined),
  all: <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll()).catch(() => [] as T[]),
}

/** サインアウトのとき：その鍵の保存をすべて消す。 */
export async function dropDb(pubkey: string) {
  if (dbp && dbName === nameFor(pubkey)) {
    try {
      ;(await dbp).close()
    } catch {
      /* 開けていなければそのまま */
    }
    dbp = null
    dbName = ''
  }
  await new Promise<void>((r) => {
    const req = indexedDB.deleteDatabase(nameFor(pubkey))
    req.onsuccess = req.onerror = req.onblocked = () => r()
  })
}
