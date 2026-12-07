# 障害対応・復旧

障害の時は、[procedures/01_triage.md](procedures/01_triage.md)から始める。

AIMSの本番の障害から復旧するための文書、部品、関連ファイルの構成と役割を示す。
仕組みは[mechanism.md](mechanism.md)にある。

## `recovery/`の構成

手順のファイルの番号は、手順を使う典型的な順(破損がある場合の流れ)で、経路によって使わない番号がある。

| ファイル | 役割 | 読む時 |
| --- | --- | --- |
| [procedures/01_triage.md](procedures/01_triage.md) | 手順の入口。読み方、全体像、障害の切り分けと経路の表、稼働したままの対処、復旧できない場合、復元に失敗した場合 | 障害の時に最初に |
| [procedures/02_prepare.md](procedures/02_prepare.md) | 復旧用のシェルを開き、値を入れる | 端末を最初に使う時 |
| [procedures/03_stop.md](procedures/03_stop.md) | 本番を止め、保全し、告知する | 止める時 |
| [procedures/04_repair.md](procedures/04_repair.md) | 破損範囲を直す。書き戻しの規則と、矢のマスの書き戻しSQLの例 | 05_resume.md、06_switch.mdから |
| [procedures/05_resume.md](procedures/05_resume.md) | 止めた本番を直して再開する | 経路の表から |
| [procedures/06_switch.md](procedures/06_switch.md) | 新しいプロジェクトへ切り替える。中止と、公開の後に合格しない時 | 経路の表から |
| [procedures/07_aftercare.md](procedures/07_aftercare.md) | 確認用アカウント、告知、作業のデータの後始末、旧本番の後始末、記録の完成 | 再開か公開の後 |
| [spec.md](spec.md) | 復旧の保証範囲、復元先の条件、復旧要件と対応する仕組み | 判断に迷った時、平常時 |
| [mechanism.md](mechanism.md) | バックアップと復元、本番の接続先、停止、公開キーの交換と端末、クライアントの再同期(同期の世代の置き方)、利用者への告知、確認のスクリプト、復旧用のシェル、CIでの検証の仕組みと、運用(設定一覧、運営者が持っておく物、復旧の時に作って消す物、定期確認と復旧訓練、変更するときの見直し) | 仕組みを知りたい時、変更する時、平常時 |
| [incident-record.md](incident-record.md) | 障害対応記録の項目 | 対応を始める時、終える時 |
| `scripts/shell.sh`、`scripts/lib/` | 復旧用のシェル。手順の端末の操作(`recovery`の各操作)の入口と処理 | 手順から呼ぶ |
| `scripts/project-ref.py` | `supabase/config.toml`から本番とプレビューのIDを読む。ワークフローと復旧用のシェルが使う | 部品から呼ぶ |
| `scripts/check-recovery.sh`、`scripts/check-*.sql` | 確認のスクリプト | 部品から呼ぶ |
| `scripts/prepare-restore.py`、`scripts/restore-db.sh`、`scripts/apply-deletions.sql`、`scripts/check-empty.sql` | 復元 | 部品から呼ぶ |
| `scripts/dump-db.sh` | バックアップの取得 | 取得のアクションから呼ぶ |
| `tests/` | CIの検証(`verify-restore.sh`、`verify-checks.sh`、`verify-tools.sh`) | CI |

復旧用のシェルの作業ディレクトリは、クローンの`.recovery-work/`(`.gitignore`にある)で、復旧の間だけある。

## `recovery/`の外の関連ファイル

| 物 | 役割 | 外にある理由 |
| --- | --- | --- |
| `.github/workflows/backup.yml`、`cd.yml`、`ci.yml` | 毎日と手動のバックアップ、反映の前のバックアップ、CI | GitHubは`.github/workflows/`のワークフローだけを読む |
| `.github/actions/backup-prod-db/` | バックアップを取って暗号化しR2へ置く部品。`recovery/scripts/dump-db.sh`を呼ぶ | 呼ぶのは`backup.yml`と`cd.yml`で、反映(デプロイ)と共有する、GitHub Actionsの部品のため |
| `apps/account-deletion-log/` | アカウント削除ログを書くWorker | アカウント削除の機能が削除のたびに書く実行時の部品で、pnpmのworkspaceのパッケージとして型検査、Knip、単体テストを受け、Cloudflareへ配備する単位のため |
| `apps/web/src/content/notice/notices.ts` | アプリの中の告知 | アプリと一緒に配信するため |
| `supabase/`(migration、テスト、`config.toml`、seed) | DBの定義、認証の設定、本番の接続先(`config.toml`の`[remotes.production]`の`project_id`) | アプリと共有し、Supabase CLIが決まった場所から読むため |
| `docs/security.md`、`docs/features/`の設計と要件 | 他の機能と共有する文書。`recovery/`の文書を参照する | 他の機能と共有するため |
