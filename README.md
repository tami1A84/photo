# 写真

iPhone の Safari（ホーム画面の Web アプリ）向けの、Nostr の写真アプリです。@twig の家族のアプリです。
＋で足した写真は公開され、写真のサーバー（Blossom）に置きます。共有アルバムも公開で、「[招待状](https://github.com/tami1A84/invitation)」で作ったアルバムも同じ棚に並びます。
2026-12-26 より前に足した写真とアルバムは暗号化してあり、そのまま自分（と参加していた人）だけが見られます。
画面・コピー・挙動は `.ghost/` のブランドガイドに従います（AGENTS.md を参照）。

## 場所

- 本番（予定）：https://photo.atwig.xyz （パスキーの rpId は `atwig.xyz`、@twig の家族で共通）
- パスキーを作れるのは `photo.atwig.xyz`、`localhost`、ビルドの環境変数 `VITE_PASSKEY_HOSTS` で足した場所です。

## 動かす

```sh
npm install
npm run dev      # http://localhost:5173 （パスキーは localhost で作れます）
npm test         # 写真とアルバムの形、足す流れ、写真のサーバー、前の暗号化した記録、画面の組み立て
npm run build    # dist/ に書き出し
python3 scripts/build-icons.py  # アイコンを書き出し直す（Pillow が必要）
```

## Nostr に書くもの

どれも公開です。

| もの | 種類 |
| --- | --- |
| ライブラリの写真 | kind:1063（NIP-94）、`a` なし |
| 共有アルバムの写真 | kind:1063、`a` はアルバムの座標（「招待状」と同じ形） |
| 共有アルバム | kind:30006（NIP-51）、ラベル `album`（`xyz.atwig.photo`）、招いた人の `p` |
| 参加 | kind:30078 `photo.atwig.xyz:join:<持ち主>:<アルバム>`、`a` はアルバムの座標 |
| お気に入り | kind:7（NIP-25） |
| 写真のファイル | Blossom（BUD-01・02）、描き直して EXIF を消した写真 |

前の暗号化したもの（読む・直す・消すだけ）：kind:30078 の `lib`・`key`・`album`・`shared`（NIP-44）と、AES-256-GCM のファイル。

詳しくは `.ghost/flow.upload.md` と `.ghost/flow.share.md`。

## 構成

- `src/lib/albums.ts` — 公開の写真と共有アルバムの形（「ゴースト」と同じ文）。
- `src/lib/image.ts` — 描き直し（EXIF を消す）。
- `src/lib/blossom.ts` — 写真のサーバー（送る・取る・消す）。
- `src/lib/records.ts`・`src/lib/album.ts`・`src/lib/crypto.ts` — 前の暗号化した写真とアルバムを開く。
- `src/lib/posted.ts` — Nostr に投稿した写真（kind:20、kind:1）を読む。
- `src/lib/store.ts` — 状態、読み込み、書き込み。
- `src/lib/memories.ts` — メモリー（一年の振り返り）の写真を、足した日時とお気に入りから選ぶ。
- `src/lib/music.ts`・`src/lib/soundtrack.ts` — メモリーの曲（@twig の動画の音をもとに、端末で計算して作る）と、流すところ。
- `src/lib/video.ts` — メモリーを MP4 にする（WebCodecs と mediabunny）。
- `src/lib/unlock.ts` — 押した処理の中でパスキーを開く（Safari の決まり）。
- `src/lib/signer.ts` — 隠した入り口（Nostr Login と NIP-07 の拡張機能）。署名・暗号化・復号を、そちらに頼む。
- `src/ui/` — ライブラリ、コレクション、共有アルバム、写真を見る画面、メモリー、シート、初回の画面。
- `public/icons/` — `.ghost/materials/app-icon-square.jpg`・`app-icon-maskable.jpg` から `python3 scripts/build-icons.py` で書き出したアイコン（`art-*.png` はアプリの中で見せる元の絵）。

## ライセンス

[The Unlicense](LICENSE)（パブリックドメイン）
