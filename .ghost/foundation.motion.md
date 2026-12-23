---
for: 押したときの反応、画面の切り替え、列の数の変化、写真を見る画面の出入り、動きを減らす設定。
materials:
  - .ghost/materials/tokens.css
---

## Usage

動きは、場所が変わったことを伝えるときだけ。Safari の View Transitions に任せ、自分でアニメーションを組まない。

## Rules

- 押したら `:active` で `--press-scale` に縮む（タブ、＋、表紙）か、不透明度（文字のボタン）。時間は `--dur-fast`。
- 格子から写真を見る画面へは View Transitions。列の数が変わるときも View Transitions で、見ていた写真の位置を保つ。
- 写真が読み込まれたら、`--dur-fast` で浮かび上がる（不透明度だけ）。
- `prefers-reduced-motion: reduce` では、View Transitions を使わず、縮む動きも止める。

## Never

- 写真を揺らす、傾ける、自動で送るスライドショーを入れない。例外は、人が押して開いたメモリー（`pattern.memory`）のゆっくり寄る動きと、溶けて移る切り替えだけ。
- スクロールのたびに写真をフェードインさせない（読み込んだときの1回だけ）。
