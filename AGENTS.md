# AGENTS.md

「写真」は、写真を自分の場所に並べ、Nostr の人と共有アルバムで分け合う、
iPhone の Safari（ホーム画面 Web アプリ）向けの Web アプリです。画面の組み立ては iOS 26 の「写真」を手本にしています。
@twig の家族のアプリです（https://github.com/tami1A84/-twig）。

## デザインとブランド

UI、コピー、鍵・署名・書き込む記録・写真のサーバーを作る前に、必ず ghost のガイドを読んでください。

```sh
npx @design-intelligence/ghost gather "<これからやること>"
npx @design-intelligence/ghost pull <当てはまるID…>
```

- トークンの出どころは `.ghost/materials/tokens.css` だけです。色・角丸・余白・時間を直接書かないでください。
- アプリアイコンの元の絵は `.ghost/materials/app-icon-source.jpg` です。描き直さないでください。ホーム画面のアイコンは白い地を残さず、`.ghost/materials/app-icon-square.jpg`・`app-icon-maskable.jpg` から `python3 scripts/build-icons.py` で書き出します。
- 変更したら `npx @design-intelligence/ghost validate` と
  `npx @design-intelligence/ghost review --base "$(git merge-base origin/main HEAD)"` を実行してください。
- 説明文は置きません。写真が公開されることを伝える1文、取り消しが難しい確認、エラーのときだけ1文出します。
- 足す写真と共有アルバムは公開です（オーナーの決定、2026-12-26）。送る前に必ず伝え、位置情報は消します。前に暗号化した写真とアルバムは公開しません（`flow.upload`・`flow.share`）。
- 署名して書くのは、人が押したときだけです。自動で書きません。
- @twig の家族で共通にする部品と決まりは `.ghost/foundation.family.md`（家族のアプリと同じ文）にあります。
  共有アルバムの読み書き `src/lib/albums.ts` は「ゴースト」と同じ文です。
  共通部品のコピー（`src/lib/keys.ts`・`src/lib/signer.ts`・`src/lib/dom.ts`・`src/lib/keyboard.ts`・`src/lib/format.ts`・`src/ui/signin.ts`・`src/ui/other-signin.ts`・`src/ui/common.ts`）を直すときは、同じ部品を持つアプリのコピーも同じに直してください。
- ガイドに書かれていない、鍵・署名・書き込む種類と書き込み先・写真のサーバー・新しい画面に関わる判断は、実装する前に人間に確認してください。
- パソコン（マウスとキーボード）での画面は `.ghost/foundation.desktop.md`。9つのアプリで同じ決まり（前半）と、このアプリの分け方（最後の節）がある。左に行き先の列を並べ（`src/ui/side.ts`、`src/main.ts` の `placeSide`）、キーは `src/lib/shortcuts.ts`。スタイルは `src/desktop.css` だけに書き、ぜんぶを `(hover: hover) and (pointer: fine)` の中に入れる。iPhone の画面は変えない（オーナーの依頼、2026-12-26）。
