// 骨組み（HTML、CSS、JS、アイコン）をキャッシュする（platform.safari）。
// 骨組みを変えたら CACHE の番号を上げる。リレーとの通信（WebSocket）、写真のサーバーには触らない。
const CACHE = 'photo-shell-v6'
// 512px のアイコンは、ホーム画面に入れるときに manifest から読むだけなので、入れない。
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/art-336.webp', '/icons/apple-touch-icon.png']

// ── 人の写真（共通部品 pictures） ──
// ページが PICTURES に入れた写真は、ネットワークより先に出す。入っていなければ普通に取りに行く。
// activate で古いキャッシュを消すときは、PICTURES を残す。
const PICTURES = 'twig-pictures-v1';
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.destination !== 'image') return;
  if (new URL(request.url).origin === self.location.origin) return;
  event.respondWith(
    caches
      .open(PICTURES)
      .then((cache) => cache.match(request.url, { ignoreVary: true }))
      .catch(() => undefined)
      .then((hit) => hit || fetch(request)),
  );
});

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PICTURES).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    // HTML はネットワークを先に。届かなければ保存した骨組み。
    e.respondWith(
      fetch(req)
        .then((res) => {
          // 骨組みとして残すのは、正しく届いたものだけ（エラーの画面を、オフラインのときに出さない）
          if (res.ok && res.type === 'basic') {
            const copy = res.clone()
            void caches.open(CACHE).then((c) => c.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/')),
    )
    return
  }
  // 名前にハッシュの付いた JS・CSS とアイコンは、キャッシュを先に。
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/'))) {
            const copy = res.clone()
            void caches.open(CACHE).then((c) => c.put(req, copy))
          }
          return res
        }),
    ),
  )
})
