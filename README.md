# 写真

iPhone の Safari（ホーム画面の Web アプリ）向けの、Nostr の写真アプリです。@twig の家族のアプリです。
写真は端末で暗号化してから写真のサーバー（Blossom）に置き、選んだ Nostr の人とだけ共有アルバムで分け合います。
画面・コピー・挙動は `.ghost/` のブランドガイドに従います（AGENTS.md を参照）。

## 場所

- 本番（予定）：https://photo.atwig.xyz （パスキーの rpId は `atwig.xyz`、@twig の家族で共通）
- パスキーを作れるのは `photo.atwig.xyz`、`localhost`、ビルドの環境変数 `VITE_PASSKEY_HOSTS` で足した場所です。

## 動かす

```sh
npm install
npm run dev      # http://localhost:5173 （パスキーは localhost で作れます）
npm test         # 暗号化、EXIF、記録の形、参加の知らせ、写真のサーバー、画面の組み立て
npm run build    # dist/ に書き出し
python3 scripts/build-icons.py  # アイコンを書き出し直す（Pillow が必要）
```

## Nostr に書くもの

| もの | 種類 | 中身 |
| --- | --- | --- |
| ライブラリの写真 | kind:30078 `photo.atwig.xyz:lib:<id>` | 自分宛ての NIP-44 |
| アルバムの鍵 | kind:30078 `photo.atwig.xyz:key:<アルバム>` | 自分宛ての NIP-44 |
| アルバムの定義 | kind:30078 `photo.atwig.xyz:album:<アルバム>` | アルバムの鍵の NIP-44 |
| アルバムの写真 | kind:30078 `photo.atwig.xyz:shared:<アルバム>:<id>` | アルバムの鍵の NIP-44 |
| 参加の知らせ | kind:1059（NIP-59）、外側は `p` と `k: 30078` | アルバムの秘密鍵 |
| 写真のファイル | Blossom（BUD-01・02） | AES-256-GCM で暗号化したバイト列 |

詳しくは `.ghost/flow.upload.md` と `.ghost/flow.share.md`。

## 構成

- `src/lib/crypto.ts` — 写真のファイルの暗号化（AES-256-GCM）。
- `src/lib/image.ts`・`src/lib/exif.ts` — 描き直し（EXIF を消す）と、撮った日時。
- `src/lib/blossom.ts` — 写真のサーバー（送る・取る・消す）。
- `src/lib/records.ts` — 記録の形と確かめ方。
- `src/lib/album.ts` — 共有アルバムの鍵と、参加の知らせ（NIP-59）。
- `src/lib/posted.ts` — Nostr に投稿した写真（kind:20、kind:1）を読む。ライブラリに並べるだけ。
- `src/lib/store.ts` — 状態、読み込み、書き込み。
- `src/lib/memories.ts` — メモリー（一年の振り返り）の写真を、撮った日時とお気に入りから選ぶ。
- `src/lib/music.ts`・`src/lib/soundtrack.ts` — メモリーの曲（@twig の動画の音をもとに、端末で計算して作る）と、流すところ。
- `src/lib/video.ts` — メモリーを MP4 にする（WebCodecs と mediabunny）。
- `src/lib/unlock.ts` — 押した処理の中でパスキーを開く（Safari の決まり）。
- `src/ui/` — ライブラリ、コレクション、共有アルバム、写真を見る画面、メモリー、シート、初回の画面。
- `public/icons/` — `.ghost/materials/app-icon-square.jpg`・`app-icon-maskable.jpg` から `python3 scripts/build-icons.py` で書き出したアイコン（`art-*.png` はアプリの中で見せる元の絵）。

## ライセンス

[The Unlicense](LICENSE)（パブリックドメイン）
