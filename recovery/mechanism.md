# 復旧の仕組み

バックアップと復元がどう動くか、なぜその形かを説明する。
障害時に読まなくても[手順](README.md)は進められる。仕組みを変えた時に直す。

## バックアップと復元の仕組み

| 項目 | 内容 |
| --- | --- |
| 取得対象 | 本番のDBのデータ(アプリの`public`と、サインインに要る`auth`。Storageなどは対象外)、スキーマ、migration履歴、バックアップのメタデータ(時刻、種類、commit、migrationの版、表ごとの行数) |
| 取得タイミング | 毎日と手動の実行(`.github/workflows/backup.yml`)と、migrationの適用の直前(`cd.yml`。取れなければ適用しない) |
| 保存先 | Cloudflare R2の非公開のバケット`aims-backup`の`backups/<UTC時刻>-<scheduled\|pre-migration>.tar.gz.age` |
| 暗号化 | GitHub Actionsの中で`age`の公開鍵で暗号化する。秘密鍵は運営者の手元の2か所だけに置き、失うとすべてのバックアップを復元できない |
| 保持 | 30日でR2のライフサイクルが消す。期間中はバケットロックで消せない |
| アカウント削除ログ | `delete_account`が、削除と同じトランザクションでWorker(`apps/account-deletion-log/`)を通して`deletions/<利用者ID>`に書く。書けなければ削除しない。中身と保持期間は`docs/features/auth/delete-account/requirements.md`の「削除される記録」に従う |
| 通知 | 失敗はGitHubの通知で、失敗と1日を過ぎた未実行はHealthchecks.ioのメールで運営者に届く |
| 適用するmigration | `recovery/scripts/prepare-restore.py`が、バックアップのメタデータに記録されたmigrationバージョンのファイルだけを、その`commit`から取り出す。状態（適用の前後、失敗後、一部適用）によらず同じ手順になる |
| DBの復元 | `recovery/scripts/restore-db.sh`が、1つの接続の1つのトランザクションで、表の排他ロック、版の照合、空の確認、データの投入、行数と外部キーの確認、アカウント削除ログの適用(`recovery/scripts/apply-deletions.sql`)を行い、すべて成功した場合だけコミットする |
| 同期の世代 | `sync_generation`の値を変えると、端末は持っているサーバーの記録の写しを取り直し、未送信の記録を送る(`docs/features/rounds/sync/design.md`) |
| アプリの中の告知 | `apps/web/public/notice.json`の告知を、アプリがすべての画面に出す。DBと認証を使わない(`docs/features/app/notice/design.md`) |

### 停止の仕組み

アプリの配信(Vercel)を止めても、端末にキャッシュしたアプリがSupabaseへ直接接続するため、本番は止まらない。
利用者向けの接続を止めるには、SupabaseのData APIを無効にする。
認証の入口(公開キー)は、停止の時点で認証が原因と疑う情報がある場合に止め、後で認証が原因か修復の対象と分かった時点と、新しいプロジェクトへ移すと決めた時点でも止める。
認証のデータを書き換える時と新しいプロジェクトの土台には、止めた後の保全を使う。
それ以外は止めない(Data APIが止まっていれば記録を読み書きできず、認証の変更は同じDBに入るため)。
止める時は、Data APIの停止を確かめてから公開キーを無効にする(公開キーを無効にすると、Data APIへの要求も鍵の拒否で返り、Data APIの状態を見分けられないため)。
公開キーが無効の間のData APIの停止は、鍵の拒否で判定せず、ダッシュボードの表示で確かめる。
`supabase/config.toml`は`[api]`の`enabled`を書かないため、CDの`config push`はData APIの有効・無効を変えない(CLI v3.1.0)。
止めるのも戻すのもダッシュボードで行う。
本番のData APIが無効の間は、`api`の他の項目(公開するスキーマなど)も送られないため、有効にした後に公開するスキーマを確かめる。

### 復元先の確認

`restore-db.sh`は、復元先が[条件](spec.md#復元先の条件)を満たさなければ、版の照合と空の確認で止める。
同じ版で中身が違うmigrationが適用済みであることは、確かめない。
空の確認では、`public`と`auth`の全ての表が0行であることを`recovery/scripts/check-empty.sql`が確かめる。
認証サービスの構造の管理の履歴`auth.schema_migrations`は対象外とする。
migrationが作る次の行は、あってよい。

- 公式の的とプリセット。固定のIDで見分け、プリセットは持ち主がないことと、距離と公式の親の組も確かめる。
- 匿名化先の利用者。メール、認証情報、メタデータ、名前などがないものに限る。

seedのテスト利用者があるDBは空ではない。
読めない表、ロックできない表、外部表など、確かめられないものがある場合も止まる。

### クライアントの再同期の仕組み

同期の世代(`sync_generation`)の値を変えると、端末は持っているサーバーの記録の写しを取り直し、未送信の記録を送る。
置き方は[README.md](README.md#クライアントの再同期)にある。仕様は[`docs/features/rounds/sync/design.md`](../docs/features/rounds/sync/design.md)にある。

## 確認のスクリプトの仕組み

`recovery/scripts/check-recovery.sh`と、それが読むSQLの判定の規則を定める。使い方と合格の条件は[README.md](README.md#確認のスクリプト)にある。

- 確認だけを行い、復旧の操作(停止、復元、書き戻し、切り替え、再開)はしない。
- DBの確かめは、読み取り専用のトランザクション(`begin transaction read only`)で行い、終わりは`rollback`にする。読み取り専用のトランザクションでは一時的な表と関数も作れないため、結果は`DO`の中の`raise notice`で出す。
- `service_role`などの秘密の鍵は使わない。HTTPの要求は公開のキー(`SUPABASE_ANON_KEY`。アプリの配信に含まれる値)を`apikey`ヘッダーだけで送り(Supabaseの指定に従い、`Authorization: Bearer`には入れない)、DBへは運営者の接続(`TARGET_URL`)で読む。接続文字列、キー、Vaultの値、利用者のIDは出力しない。
- 出力は、項目ごとに「合格」「不合格」「判定できない」のいずれかと理由である。合格は、条件を満たすと確かめられた場合だけにする。

| ファイル | 役割 |
| --- | --- |
| `recovery/scripts/check-recovery.sh` | 入口。サブコマンド`stopped`、`deletions`、`pre-resume` |
| `recovery/scripts/check-deletions.sql` | アカウント削除ログの利用者の行(`auth.users`)と認証手段(`auth.identities`)がないこと |
| `recovery/scripts/check-pre-resume.sql` | 再開の前の確認のDBの項目: 権限(利用者の権限に切り替えて読む)と、アカウント削除ログの送り先(Vaultの2件) |
| `recovery/scripts/check-writeback.sql` | 書き戻しの検出。書き戻しのトランザクションの中で、確定の前に読む |

判定の規則:

| 項目 | 合格 | 不合格 | 判定できない |
| --- | --- | --- | --- |
| Data APIの表(`rounds`の読み取り)とRPC(`readable_round_ids`) | Supabaseの停止の応答(下)を受けた | 2xx(要求が通った)。`42501`かPostgRESTのエラー(要求がData APIかDBに届いた) | 接続の失敗、TLSの失敗、時間切れ(既定15秒)、5xx、そのほかの想定外の応答 |
| 認証の入口(`--auth`。`/auth/v1/settings`) | 無効にしたキーへの拒否の応答(下) | 2xx | 同上 |
| アカウント削除ログの利用者 | `auth.users`と`auth.identities`の件数がどちらも0 | どちらかが1以上 | 一覧の形の誤り(利用者IDの形でない行)、接続の失敗、SQLの失敗 |
| `revision`と変更履歴の最大 | 範囲のラウンドに属するラウンド、距離、矢の全ての行で、`revision`がその対象の変更履歴の`revision`の最大と等しい | 等しくない行がある(件数を出す) | 範囲の一時表`pg_temp.writeback_rounds`がない、SQLの失敗 |
| 所有者のいないラウンドと管理者のいないチーム | `round_owners`のないラウンドと、管理者(`admin`)のメンバーのないチームが、DB全体で0 | 1以上 | SQLの失敗 |
| 権限 | 持ち主の権限で指定のラウンドを1件読め、読めないはずの利用者は0件、`anon`は権限の拒否 | どれかが違う | 指定のラウンドか利用者がない、SQLの失敗 |
| アカウント削除ログの送り先 | Vaultに2件があり、送り先が`--endpoint`の値と一致し(末尾の`/`の有無だけは同じとみなす)、鍵が空でない。送り先へ要求は送らない | 送り先が`--endpoint`と違う(`disabled`、別のURLを含む)、鍵が空、どちらかがない | `--endpoint`がないか`https://`で始まらない、Vaultを読めない、SQLの失敗 |
| Data APIの状態(`pre-resume --old`) | 表とRPCの合格と同じ | 同じ | 同じ |
| Data APIの状態(`pre-resume --new`) | 匿名の`rounds`の読み取りが`42501`で拒否される | 2xx、または停止の応答(止まったまま) | 表とRPCの判定できないと同じ |

停止の応答の見分け方:

- 合格にするのは、Data APIを無効にした時にSupabaseが返す応答の形(HTTPの状態と、本文のエラーの識別子の組)と一致した場合だけにする。この形は、スクリプトの中の定数として持つ。
- 形が決まるまでは定数を空にする。その間は停止の合格を出さない。既知の稼働の応答(Data APIの2xx、`42501`、PostgRESTのエラー、認証の入口の2xx)は、停止の応答の形を知らなくても判定できるため、不合格(止まっていない)にする。それ以外の応答は「判定できない」にする。届かなかった要求や想定外の応答を、止まったと判定しないためである。
- 応答の相手がSupabaseであることは、`SUPABASE_URL`へのTLSの接続で、証明書を検証して確かめる(`curl`の既定。`--insecure`を使わない)。

スクリプトで確かめない項目は、認証サービスが利用者を読めることと、認証の設定である。認証サービスの利用者の一覧を読む口は、管理の口(`service_role`の鍵が要る)だけで、公開のキーで読める認証の設定は一部だけのため、手順書の手作業(ダッシュボードのAuthentication)に残す。

書き戻しのトランザクションから`check-writeback.sql`を呼ぶ形は[README.md](README.md#破損データの書き戻し)にある。
`check-writeback.sql`は読むだけで、不合格か判定できないがあれば`raise exception`でトランザクションを失敗させる。失敗したトランザクションは確定できない。

### CIでの検証

`recovery/tests/verify-restore.sh`は取得と復元を、`recovery/tests/verify-checks.sh`は確認のスクリプトの合格、不合格、判定できないの各場合を、CIの`DB Test`のジョブのローカルのSupabaseで確かめる(`.github/workflows/ci.yml`)。
CIで作れないもの(本番のData APIと認証の入口の応答、本番の接続の形)は、確かめられない。

## 関連ファイル

`recovery/`の外にあり、復旧と関わる物は次のとおり。

| 物 | 役割 | 外にある理由 |
| --- | --- | --- |
| `.github/workflows/backup.yml`、`cd.yml`、`ci.yml` | 毎日と手動のバックアップ、反映の前のバックアップ、CI | GitHubは`.github/workflows/`のワークフローだけを読む |
| `.github/actions/backup-prod-db/` | バックアップを取って暗号化しR2へ置く部品。`recovery/scripts/dump-db.sh`を呼ぶ | 呼ぶのは`backup.yml`と`cd.yml`で、反映(デプロイ)と共有する、GitHub Actionsの部品のため |
| `apps/account-deletion-log/` | アカウント削除ログを書くWorker | アカウント削除の機能が削除のたびに書く実行時の部品で、pnpmのworkspaceのパッケージとして型検査、Knip、単体テストを受け、Cloudflareへ配備する単位のため |
| `supabase/`(migration、テスト、`config.toml`、seed) | DBの定義と認証の設定 | アプリと共有し、Supabase CLIが決まった場所から読むため |
| `docs/security.md`、`docs/features/`の設計と要件 | 他の機能と共有する文書。`recovery/`の文書を参照する | 他の機能と共有するため |
