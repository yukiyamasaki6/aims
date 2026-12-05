# フロントエンド実装

## 技術

React Server Componentsを既定とする。
`use client` は必要な範囲に限定する。
画面の構成にはTailwind CSSと既存の共通部品を用いる。

## 構造

配置と依存関係は `docs/architecture.md` に従う。
UIコンポーネントから業務上の判断を分離する。
外部の失敗はinfrastructureで内部の契約に変換する。
業務規則による入力の拒否はdomainが結果として返す。

## 構成要素の命名

| 構成要素 | ファイル名 | 型・生成関数 |
| --- | --- | --- |
| 手続き | `<手続き名>.ts` | `<手続き名>` / `create<手続き名>` |
| 画面の窓口 | `<画面>-store.ts` | `<画面>Store` / `create<画面>Store` |
| 約束 | `<能力>.ts` | 能力を表す名詞 |
| 約束の実装 | `<技術>-<能力>.ts` | `create<技術><能力>` |
| 型のみ | `<概念>-types.ts` | — |
| 定数のみ | `<概念>-constants.ts` | — |

ファイル名はkebab-caseとする。
手続きの型名は動作や役割を表す名詞とする。
約束の実装名は、技術による区別が不要な場合は能力名だけとする。

## 経路

経路の定義は `src/routes.ts` に置く。
機能固有の経路の判定と変換はdomainに置く。

## 文言

利用者に届く文言はnext-intlで管理する。
機能固有の文言は `ui/<機能>-messages.ts` に置く。
共有画面部品の文言は `components/screen-messages.ts` に置く。
文言の一覧は `src/i18n/messages.ts` に登録する。
domainとapplicationは利用者に示す結果の種類を返す。
結果の種類と文言の対応は型で保証する。
文言の直書きと未使用の文言は既存の検査に従う。
