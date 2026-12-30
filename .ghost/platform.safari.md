---
for: HTMLのhead、マニフェスト、アプリアイコン、ビューポート、スクロール、入力欄、ストレージ、オフライン、バッジ、共有、View Transitions、配信の設定。
materials:
  - .ghost/materials/app-icon-source.jpg
  - index.html
  - public/manifest.webmanifest
  - public/sw.js
  - vercel.json
  - scripts/build-icons.py
---

## Usage

前提は **iOS 18以降のSafariで、ホーム画面に追加したWebアプリ**。タブで開いても動くが、基準はホーム画面から起動した状態。
ネイティブらしさは、OSの仕組みにそのまま乗ることで作る：文書のスクロール、システムフォント、日付と時刻の入力欄のOSのホイール、
`<dialog>` と popover、View Transitions、共有シート（写真の保存）、アプリのバッジ、写真の選び方（HEIC を含む）、GestureEvent（つまむ）、scroll-snap。

## Rules

### head とマニフェスト

- ビューポートは `width=device-width, initial-scale=1, viewport-fit=cover`。拡大を禁止しない（Obligation）。
- `theme-color` はライトとダークで2つ（値は `--bg`）。`color-scheme` は `light dark`。`format-detection` で電話番号の自動リンクを止める。
- `manifest.webmanifest`：`"display": "standalone"`、`"lang": "ja"`、`"name"`・`"short_name"` は「写真」、`id` と `start_url` は `/#/`。

### アプリアイコン

- 元の絵は `.ghost/materials/app-icon-source.jpg`（1024×1024、粘土の花。オーナーから受け取った絵、@twig の `photos.jpg` と同じ）。描き直さず、色も変えない。アプリの中の画面で見せる絵（`art-*`）は、元の絵を縮めるだけ。
- ホーム画面とタブのアイコンは、白い地を残さず、粘土の色を端まで（オーナーの依頼、2026-12-23）。元の絵の粘土の地を端まで延ばした
  `.ghost/materials/app-icon-square.jpg` と、引きにして被写体を安全な円に収めた `app-icon-maskable.jpg` から書き出す。被写体は描き直さない。
- `scripts/build-icons.py` で書き出す：`apple-touch-icon` 180px、32px、192px・512px（`any`）、512px の maskable。
- 角丸は付けない（OSが付ける）。地は透過にしない。

### 画面とスクロール

- 高さは `100dvh` と `env(safe-area-inset-*)`。`100vh` は使わない。
- スクロールするのは文書（`body`）。ステータスバーのタップで先頭へ。ライブラリを開いたら、下の端へ1回だけ移す（アニメーションなし）。
- 格子のますは `content-visibility: auto`。写真は IntersectionObserver で近づいたときだけ取りに行く。
- つまむのは Safari の `gesturestart`・`gesturechange`・`gestureend`（iPhone と Mac のトラックパッド）。
- 写真を見る画面は `scroll-snap-type: x mandatory`、`overscroll-behavior: contain`。
- 押せる要素は `-webkit-tap-highlight-color: transparent` と `touch-action: manipulation`。
- 見出しの帯は `backdrop-filter` と `mask-image` で、下へ向かって薄くぼかす。使えないときは不透明な帯。
- シートとキーボード：共通部品 `src/lib/keyboard.ts`（`foundation.family`）。
- パスキー（Face ID）は、押した処理の中でしか開けない（`flow.signin`）。

### データ

- 端末の保存は IndexedDB（鍵ごと）：受け取った記録、前の暗号化した記録の復号した中身と、復号した並べる写真。表示を速くするためだけ。書き込みの元にしない。サインアウトで消す。
- リレーから読むのは、前に読んだところより新しい分だけ（共通部品 `src/lib/since.ts`。カレンダー・招待状と同じ）。リレーと読むものの組ごとに「どこまで読んだか」を端末に残し、2日分は重ねる。
  初めて読むリレーと、自分のものは1週間に一度、ほかの人のもの（招かれたアルバム、アルバムの写真）は1日に一度、まるごと読む。リレーが最後まで返事をして、端末に保存できたときだけ進める（オーナーの依頼、2026-12-30）。
- 起動のあと `navigator.storage.persist()` を頼む（消されにくくする）。
- Service Worker がキャッシュするのは骨組みと、自分と連絡先の人のアイコンだけ（共通部品 `pictures`）。リレーとの通信と、投稿やアルバムの写真は入れない。
- 参加の知らせの数を `navigator.setAppBadge()` で出す（使えるときだけ）。

### 配信

- 置き場所は `photo.atwig.xyz`（Vercel。@twig の `foundation.newapps`）。
- CSP：`connect-src 'self' wss: https:`（リレーと写真のサーバー）、`img-src 'self' data: blob: https:`（公開の写真と、自分と連絡先のプロフィールの写真は https:、前の暗号化した写真は blob: の URL）。

## Never

- `user-scalable=no` や `maximum-scale` を使わない。
- `alert`・`confirm`・`prompt` を使わない。代わりにシート。
- 外のサイトのフォント、画像、計測のスクリプトを読み込まない。
