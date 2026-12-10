# アーキテクチャ方針

アプリの全ての機能のコードに適用する構造の規則を書く。
規則のねらいは次の3つである。

- 依存を内向きに保つ。業務の規則を持つコード(domain)は、画面や外部とのやりとりを持つコードに依存しない。
- domainを純粋に保つ。domainは、ブラウザや実行環境の機能に触れず、同じ入力に同じ結果を返す。
- 基盤SDKを使うコードを、外側の層に閉じ込める。基盤SDKは、DB、端末の保存、Service Worker、サーバーの実行環境を扱う外部のライブラリで、R2に列挙する。

第1〜3節のパスは`apps/web/src/`からの相対パスである。構造の規則は、テストのファイル(`*.test.*`、`*.spec.*`、`*-test-helpers.*`)には適用しない。

## 1. 構造

| 種類 | 置き場 | 役割 |
| --- | --- | --- |
| domain | `features/<機能>/domain/` | 業務の規則と型。純粋なTypeScriptで書く |
| application | `features/<機能>/application/` | 操作の手順と、外部(DB、端末の保存など)に頼む処理の型(インターフェース。実装を持たない) |
| ui | `features/<機能>/ui/` | 画面の部品 |
| infrastructure | `features/<機能>/infrastructure/` | applicationが定めたインターフェースの実装と、外部へのアクセス |
| 機能の入口 | `features/<機能>/index.ts` | ほかの機能へ公開する型を、まとめて再公開するファイル。公開する名前がある機能だけが持つ |
| 共有の技術 | `lib/<技術>/contract/`、`lib/<技術>/infrastructure/` | 複数の機能が使う、業務の言葉を含まない技術(時計、通信の状態など)のインターフェースと実装 |
| 共有の手順 | `shared/<名前>/` | 複数の機能が使う、業務の言葉を含まない型と手順(取得の結果の種類、認証を確かめた取得など)。全ての機能の層より内側に置き、外部には`lib/*/contract`のインターフェースを通してだけ触れる |
| 共有の画面部品 | `components/`、`hooks/`、`lib/utils.ts` | 業務の言葉を含まない画面の部品 |
| コンテンツ | `content/<名前>/` | 運営が書くデータや文書(お知らせ、規約)。業務の判断を持たない |
| 経路表 | `routes.ts` | 画面のURLの定数と、URLを作る関数。ほかのファイルを何も参照しない |
| アプリの入口 | `app/`、`proxy.ts`、`i18n/` | 具体的な実装と操作の手順を生成し、機能へ渡す。業務の判断は持たない |
| 生成型 | `types/supabase.ts` | DBの定義から自動で生成した、表とRPCの型 |

機能は、利用者が1つの名前で呼べる能力の単位で分ける。機能のディレクトリの中には、層(domain、application、ui、infrastructure)のディレクトリと機能の入口だけを置く。使わない層のディレクトリは置かない。

## 2. 規則

1. R1 domainがimportしてよいのは、同じ機能のdomain、共有の手順、経路表、生成型(型としてだけ)である。domainと共有の手順は、`window`、`document`、`localStorage`、`fetch`、`process`、`crypto`など、実行環境が用意するグローバルな値を参照しない。
2. R2 基盤SDK(`@supabase/*`、`idb`、`serwist`、`@serwist/*`、`next/server`、`next/headers`)をimportしてよいのは、`infrastructure/`とアプリの入口だけである。`react`、`next/link`、`next-intl`など画面を作るためのパッケージは、基盤SDKに含めない。
3. R3 依存の向きは、次の表に書いたものだけを許し、表に無い向きは禁止する。`ui`と`infrastructure`は互いにimportしない。機能の外から機能をimportするときは、`@/features/<機能>`(機能の入口)だけをimportする。
4. R4 importの循環を禁止する。機能の間の依存は一方向にする。
5. R5 DBの表とRPCの型は、生成型から`Pick`や`Omit`で導く。生成型と同じ列を持つ型を手で書かない。domainは、生成型を`import type`でだけ読んでよい。

| importする側 | importしてよい先 |
| --- | --- |
| domain | 同じ機能のdomain、共有の手順、経路表、生成型(`import type`だけ) |
| application | 同じ機能のdomainとapplication、`lib/*/contract`、共有の手順、ほかの機能の入口(型だけ)、経路表 |
| ui | 同じ機能のdomain、application、ui、共有の画面部品、共有の手順、経路表、画面を作るためのパッケージ |
| infrastructure | 同じ機能のdomain、application、infrastructure、`lib/*/contract`、共有の手順、ほかの機能の入口、生成型、基盤SDK |
| 共有の手順 | 同じ`shared/<名前>`の中、`lib/*/contract` |
| `lib/*/contract` | 同じ`lib/<技術>/contract`の中だけ |
| `lib/*/infrastructure` | `lib/*/contract`、同じ技術の`lib/*/infrastructure`、生成型、基盤SDK |
| 共有の画面部品 | 共有の画面部品、経路表、画面を作るためのパッケージ |
| コンテンツ | 同じコンテンツ、ほかの機能の入口(型だけ) |
| アプリの入口 | 全て。コンテンツをimportしてよいのは、アプリの入口だけである。`lib/*/infrastructure`をimportしてよいのは、アプリの入口だけである |

- importのパスの書き方: 機能の中では相対パスで書く。機能の外から機能へは`@/features/<機能>`と書く。アプリの入口から機能の中へは、層のディレクトリまでのパスで書く。
- uiは、画面の動きに合わせるために、`window`、`document`、`setTimeout`を使ってよい。

## 3. 検査

- R1〜R4は、`biome.json`の`overrides`の設定が違反を止める。この検査は`pnpm lint`で実行される。規則の例外は、設定でパスを除外するか、コードの側に理由を書いたコメント1行を置いて示す。
- レビューでは、R5と、ほかの機能の入口を型としてだけimportしていることの2点を確かめる。biomeは、型だけのimportと値のimportを区別できないためである。domainが生成型を値としてimportしていないことも、このレビューで確かめる。共有の手順が実行環境のグローバルな値を参照しないこと(R1)も、レビューで確かめる。
- 規則を足すのは、次の3つの全てに当てはまるときだけにする。規則が崩れたときの害が、ほかの機能に広がるか、元に戻せない。規則が近いうちに崩れる見込みが高い。規則を守る費用が、設定の数行かレビューの1項目に収まる。
- サーバー専用のコード(`service_role`、認証サービスの管理用API、`next/headers`)を初めて置くPRでは、それらをサーバーの外で読み込めないようにする`server-only`の規則を足す。
