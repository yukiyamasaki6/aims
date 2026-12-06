# フロントエンド実装

パスは `apps/web/` からの相対とする。

## 技術

Next.jsは `package.json` の版のAPIに従い、非推奨のパターンを使わない。
App Routerのコードを書く前に、その版の仕様を `node_modules/next/dist/docs/` で確かめる。
React Server Componentsを既定とし、`use client` は必要な範囲に限定する。
画面の構成にはTailwind CSSと既存の共通部品(`src/components/ui/`)を用いる。

## 構造

UIコンポーネントから業務上の判断を分離する。
外部の失敗はinfrastructureで内部の結果に変換し、外部の例外を内側へ出さない。
業務規則に反する入力は、domainが例外でなく拒否の結果として返す。

## 構成要素の命名

| 構成要素 | ファイル名 | 型・生成関数 |
| --- | --- | --- |
| 手続き | `<手続き名>.ts` | `<手続き名>` / `create<手続き名>` |
| 画面の窓口 | `<画面>-store.ts` | `<画面>Store` / `create<画面>Store` |
| 約束 | `<能力>.ts` | 頼むことや読み出す対象を表す名詞 |
| 約束の実装 | `<技術>-<能力>.ts` | `create<技術><能力>` |
| 型だけ・定数だけ | `<概念>-types.ts` / `<概念>-constants.ts` | — |

ファイル名はkebab-caseとする。
手続きの型名は、`<対象><動作の名詞形>`(`RoundDeletion`)、対象を持たない操作名(`SignIn`)、役割の名詞(`OpSender`)のいずれかとし、動詞で始めない。
手続きの結果の型は、手続きの型名を接頭にする(`PresetSavingResult`)。
約束の実装名は、技術による区別が不要な場合は能力名だけとする。
`-types`・`-constants` は型だけ・定数だけのファイルに限り、関数を持つファイルは概念の名前にする。

## 経路

経路の値と経路を作る関数は `src/routes.ts` だけに置く。
機能固有の経路の判定・変換は `src/features/<機能>/domain/<概念>-routes.ts` に置く。
経路の値は`<名前>_PATH`(集合は`_PATHS`)、経路の部品は`_ID`・`_PREFIX`・`_PARAM`、経路を作る関数は`<名前>Path`、判定の関数は`is…`、変換の関数は`<対象>Of`などとする。

## 文言

利用者に届く文言はnext-intlで管理する。
next-intlのルーティング機能(URLのロケール)とミドルウェアは使わない。
機能固有の文言は `src/features/<機能>/ui/<機能>-messages.ts`、共有画面部品の文言は `src/components/screen-messages.ts` にTypeScriptで置き、`src/i18n/messages.ts` に登録する。
文言のキーはcamelCaseとし、結果の種類の文言は種類の名前を、画面部品の文言は部品の名前を接頭にする。
domainとapplicationは文言もキーも持たず、利用者に示す結果の種類を返す。
結果の種類と文言の対応は、種類の型に対する `satisfies` で保証する。
文言の直書きと未使用の文言は `pnpm lint` が検査する。
