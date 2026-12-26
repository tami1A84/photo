---
name: untrusted-content
description: アルバムの名前・プロフィールの名前を、HTMLとしてではなくテキストとして描画している。受け取った記録と写真を確かめてから使う。
severity: high
references:
  - foundation.family
  - flow.share
---

アルバムの名前、kind:0 の名前、参加の知らせのアルバムの名前を画面に出す箇所をすべて確認する。
`innerHTML`、`insertAdjacentHTML`、`outerHTML`、テンプレート文字列でHTMLを組み立てて差し込んでいれば指摘する。
記録を、署名と種類を確かめずに使っていれば指摘する。前の暗号化した写真のバイト列を、SHA-256 を確かめずに復号していれば指摘する。
サーバーと写真の URL が `https:` 以外を通していれば指摘する。
