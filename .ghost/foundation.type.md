---
for: 文字を含むものすべて。書体、大きさ、太さ、Dynamic Type、数。
materials:
  - .ghost/materials/tokens.css
---

## Usage

書体はシステムフォントだけ（日本語はヒラギノ）。Webフォントは読み込まない。
階層は、大きな見出し（`--text-large`）と区切りの見出し（`--text-section`）の2段だけ。あとは本文とラベル。

## Rules

- 文字のスタイルは `tokens.css` の `--text-*` だけ。
- ルートは `font: -apple-system-body`。大きさは `rem` で書き、`px` で書かない（入力欄の下限 `--input-text-min` を除く）。
- 項目の数は「715 項目」（数と「項目」のあいだに空白）。数は `tabular-nums`。
- 写真を見る画面の上は、日付（「2026年12月22日」）と時刻（「15:45」）。共有アルバムで他の人の写真なら、時刻のあとに「・名前」。
- 日本語は `line-break: strict`。

## Never

- Webフォントや装飾的な書体を足さない。
- 写真の上に長い文を置かない。名前は2行まで。
