---
name: encrypted-only
description: 外へ出る写真と記録は、端末で暗号化したものだけ。秘密の値を外へ出していない。
severity: high
references:
  - flow.upload
  - flow.share
---

`putBlob(`・`upload(` に渡すバイト列が `seal(` の結果か、`publish(` に渡す kind:30078 の中身が `selfEncrypt(`・`sealForAlbum(` の結果（または消したときの空）かを確かめる。
描き直していない元のファイル、ファイル名、EXIF、アルバムの秘密鍵、写真の鍵が、記録の中身のほか（タグ、URL、ログ、localStorage）に出ていれば指摘する。
gift wrap の外側のタグが `p` と `k` のほかにあれば指摘する。
Nostr に投稿した写真（`posted.ts`）は、もう公開されている写真を読むだけ。これを送り直す・アルバムに入れる・暗号化した記録に `src` を入れるコードがあれば指摘する。
