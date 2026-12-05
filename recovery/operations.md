# 復旧の運用

設定の一覧、定期確認と復旧訓練、変更するときの見直しを定める。平常時に読む。

## 設定一覧

| 置き場所 | 設定 |
| --- | --- |
| GitHub Secrets | `BACKUP_R2_ACCESS_KEY_ID`、`BACKUP_R2_SECRET_ACCESS_KEY`、`BACKUP_HEALTHCHECK_PING_URL`と、`cd.yml`が参照する認証の秘密 |
| GitHub Variables | `BACKUP_R2_ENDPOINT`、`BACKUP_R2_BUCKET`、`BACKUP_AGE_RECIPIENT`(`age`の公開鍵)、`SUPABASE_PROD_PROJECT_ID`(CDと毎日のバックアップの接続先)、`GOOGLE_OAUTH_PROD_CLIENT_ID` |
| `supabase/config.toml` | `[remotes.production]`の接続先(`project_id`)と認証の設定 |
| 本番のVault | `account_deletion_log_endpoint`(WorkerのURL)、`account_deletion_log_key`(Workerの秘密`authKey`と同じ値) |
| Vercelの本番の環境変数 | `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| Googleの管理画面 | 本番のクライアントの戻り先(`https://<プロジェクトID>.supabase.co/auth/v1/callback`) |

## 定期確認と復旧訓練

| 確認項目 | タイミング |
| --- | --- |
| Healthchecks.ioのチェックがupで、R2の`backups/`に毎日のバックアップがある | 毎日(失敗と未実行は通知が届く) |
| CDのmigrationと`config push`が成功している | `supabase/`の変更をmainへ入れるたび |
| 本番で、メールとGoogleのサインインが通る | 普段の利用のたび |

復元処理、バックアップの形式、認証設定、この文書の復旧手順、確認のスクリプトが確かめる項目や本番での接続の仕方を変更したとき、または`recovery/`の外に置く仕組み(取得と反映のワークフロー、取得のアクション、アカウント削除ログのWorker、`supabase/`。[関連ファイル](mechanism.md#関連ファイル))を変更したときは、復旧手順を通して確認し直す。実際の本番データを使う確認では、利用者に影響する操作と検証環境の区別を明確にし、安全な復元先を使用する。

## 変更するときの見直し

変更のときは、次を行う。

- migrationやワークフローを変えたら、この文書の手順と食い違っていないかを見る。
- Supabase CLIの版を上げるときは、`config.toml`が書かない`api.enabled`を`config push`が書かないことを、リリースノートか、次の復旧訓練の停止中にCDを手で実行して確かめる。
- 復元の処理、依存する表、`purge_account`を変えるときは、保持中のバックアップの構造でも、空の確認と復元が成り立つことを確かめる。
- 削除の処理かチームの管理者の規則を変えるときは、`recovery/scripts/apply-deletions.sql`の規則を見直す。
- 公式の的やプリセットの行を追加・変更するmigrationを足すときは、`recovery/scripts/check-empty.sql`の固定のIDと親子の組に足す。保持中のバックアップの復元に要る旧IDと組は消さない。
