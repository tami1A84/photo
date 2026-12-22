---
for: 写真を追加する、ライブラリの記録（お気に入り・最近削除した項目）を書く。描き直し、暗号化、写真のサーバー、リレーに書く記録。
materials:
  - https://github.com/nostr-protocol/nips/blob/master/78.md
  - https://github.com/nostr-protocol/nips/blob/master/44.md
  - https://github.com/hzrd149/blossom
  - github:tami1A84/post/app/upload.js
---

## Usage

写真は、外へ出る前に端末で暗号化する。サーバーに置くのは暗号化したバイト列、リレーに書くのは暗号化した記録だけ。
リレーとサーバーから見えるのは、記録の d タグ、作者、時刻、ファイルの大きさだけ。写真、日付、名前は見えない。

## Rules

- 選ぶのは `<input type="file" accept="image/*" multiple>`（iOSの写真の選び方とカメラがそのまま使える。HEIC も Safari が読む）。
- 描き直す（`src/lib/image.ts`）：向きを焼き込み、EXIF と位置情報を消す。見る写真は長い辺4096pxまで・面積1600万画素まで（JPEG 0.9、PNGはPNG）、並べる写真は短い辺480px（JPEG 0.8）。
- 撮った日時は、元の JPEG の EXIF（DateTimeOriginal と時差）だけを読み、記録の中にだけ入れる。なければファイルの日時。
- 暗号化（`src/lib/crypto.ts`）：1枚ごとに新しい AES-256-GCM の鍵と nonce。ファイルの名前は、暗号化したバイト列の SHA-256。
- 写真のサーバー：自分のサーバー一覧（kind:10063、`server` タグの並び、3つまで）。なければ規定の `https://blossoml3001.site`（「ポスト」と同じ、オーナーの指定）。
  送るのは `PUT /upload`（`Content-Type: application/octet-stream`）、認証は kind:24242（`t` は upload、`x` はファイルの SHA-256、2時間で切れる）。返事の `sha256` が合えば成功。受け付けなければ次のサーバー。
- 取りに行くのは `GET /<sha256>`。受け取ったバイト列の SHA-256 が名前と合わなければ使わない。
- 記録：kind:30078、`d` は `photo.atwig.xyz:lib:<乱数>`、中身は自分宛ての NIP-44（Nosskey の `nip44Encrypt`）。中身は2つのファイルの参照（SHA-256・鍵・nonce・大きさ）、サーバー、撮った日時、追加した日時、お気に入り、最近削除した日時。
- 順番：描き直し・暗号化（鍵は要らない）→「N枚の写真」の確認で「追加」→ Face ID → まとめて署名（記録と認証）→ 2枚ずつ送る → 両方のファイルが受け付けられてから記録をリレーへ。
- 記録は、自分の書き込み用リレーと `wss://yabu.me` に送る。1つ以上が `OK true` を返したら成功。どこにも届かなかったら「!」を付けて残し、もう一度試せるようにする。
- お気に入り・最近削除した項目は、同じ d の記録を書き直す（置き換えられるイベント）。

## Never

- 暗号化していないファイルや、元のファイル名を送らない。
- 位置情報を記録にも残さない。
- 自動で送らない。代わりに、「追加」を押したときだけ（Face ID のキャッシュがあれば、選んだあとすぐ）。
