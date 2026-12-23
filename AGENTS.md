# AGENTS.md

「写真」は、写真を自分の場所にしまい、選んだ Nostr の人とだけ共有アルバムで分け合う、
iPhone の Safari（ホーム画面 Web アプリ）向けの Web アプリです。画面の組み立ては iOS 26 の「写真」を手本にしています。
@twig の家族のアプリです（https://github.com/tami1A84/-twig）。

## デザインとブランド

UI、コピー、鍵・署名・暗号化・書き込む記録・写真のサーバーを作る前に、必ず ghost のガイドを読んでください。

```sh
npx @design-intelligence/ghost gather "<これからやること>"
npx @design-intelligence/ghost pull <当てはまるID…>
```

- トークンの出どころは `.ghost/materials/tokens.css` だけです。色・角丸・余白・時間を直接書かないでください。
- アプリアイコンの元の絵は `.ghost/materials/app-icon-source.jpg` です。描き直さないでください。ホーム画面のアイコンは白い地を残さず、`.ghost/materials/app-icon-square.jpg`・`app-icon-maskable.jpg` から `python3 scripts/build-icons.py` で書き出します。
- 変更したら `npx @design-intelligence/ghost validate` と
  `npx @design-intelligence/ghost review --base "$(git merge-base origin/main HEAD)"` を実行してください。
- 説明文は置きません。新規共有アルバムの1文、取り消しが難しい確認、エラーのときだけ1文出します。
- 外へ出す写真と記録は、端末で暗号化したものだけです（`flow.upload`・`flow.share`）。
- 署名して書くのは、人が押したときだけです。自動で書きません。
- @twig の家族で共通にする部品と決まりは `.ghost/foundation.family.md`（家族のアプリと同じ文）にあります。
  共通部品のコピー（`src/lib/keys.ts`・`src/lib/dom.ts`・`src/lib/keyboard.ts`・`src/lib/format.ts`・`src/ui/signin.ts`・`src/ui/common.ts`）を直すときは、同じ部品を持つアプリのコピーも同じに直してください。
- ガイドに書かれていない、鍵・署名・暗号化の方式・書き込む種類と書き込み先・写真のサーバー・新しい画面に関わる判断は、実装する前に人間に確認してください。
