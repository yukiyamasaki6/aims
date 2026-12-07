# 復旧の仕組み

バックアップと復元、停止、確認、復旧用のシェルがどう動くか、なぜその形かを説明し、平常時の運用を定める。
障害の時に読まなくても、[手順の入口](procedures/01_triage.md)から進められる。仕組みを変えた時に直す。

## バックアップと復元の仕組み

| 項目 | 内容 |
| --- | --- |
| 取得対象 | 本番のDBのデータ(アプリの`public`と、サインインに要る`auth`。Storageなどは対象外)、スキーマ、migration履歴、バックアップのメタデータ(時刻、種類、commit、migrationの版、表ごとの行数) |
| 取得タイミング | 毎日と手動の実行(`.github/workflows/backup.yml`)と、migrationの適用の直前(`cd.yml`。取れなければ適用しない) |
| 取得の接続先 | [本番の接続先](#本番の接続先)のプロジェクト |
| 保存先 | Cloudflare R2の非公開のバケット`aims-backup`の`backups/<UTC時刻>-<scheduled\|pre-migration>.tar.gz.age` |
| 暗号化 | GitHub Actionsの中で`age`の公開鍵で暗号化する。秘密鍵は運営者の手元の2か所だけに置き、失うとすべてのバックアップを復元できない |
| 保持 | 30日でR2のライフサイクルが消す。期間中はバケットロックで消せない |
| アカウント削除ログ | `delete_account`が、削除と同じトランザクションでWorker(`apps/account-deletion-log/`)を通して`deletions/<利用者ID>`に書く。書けなければ削除しない。中身と保持期間は`docs/features/account/delete-account/requirements.md`の「削除される記録」に従う。同じ要求で、法定記録を暗号化して`provision-records/<利用者ID>/<削除の時刻>.age`にも書く(復旧では使わず、消さない。中身は`docs/features/account/legal/design.md`)。法定記録を先に書き、どちらかを書けなければ削除しない |
| 通知 | 失敗はGitHubの通知で、失敗と1日を過ぎた未実行はHealthchecks.ioのメールで運営者に届く |
| 適用するmigration | `recovery/scripts/prepare-restore.py`が、バックアップのメタデータに記録されたmigrationバージョンのファイルだけを、その`commit`から取り出す。状態（適用の前後、失敗後、一部適用）によらず同じ手順になる |
| DBの復元 | `recovery/scripts/restore-db.sh`が、1つの接続の1つのトランザクションで、表の排他ロック、版の照合、空の確認、データの投入、行数と外部キーの確認、アカウント削除ログの適用(`recovery/scripts/apply-deletions.sql`)を行い、すべて成功した場合だけコミットする |

### 本番の接続先

本番のプロジェクトのIDは、`supabase/config.toml`の`[remotes.production]`の`project_id`の1か所だけに置く。

- `recovery/scripts/project-ref.py`がこの値を読む。20文字の英小文字でない場合と、`[remotes.preview]`と同じIDの場合は失敗する(本番の設定をプレビューへ当てる誤りを、接続の前に止める)。
- CD(`cd.yml`)と毎日のバックアップ(`backup.yml`)は、この値で`supabase link`し、その前に`本番のプロジェクト: <ID>`を記録に出す。読み出しに失敗すれば、接続の前に止まる。接続先とSupabase CLIの本番の設定の上書き(`[remotes.production]`)は同じ値から決まるため、常に一致する(一致した実行の記録には`Loading config override: [remotes.production]`が出る)。
- 本番を新しいプロジェクトへ切り替えることと旧本番へ戻すことは、この1行を変えるPRを運営者がGitHubの画面で作り、必須のチェックの後にマージするだけで行う。マージで動くCDは、mainの先頭の値の先へ当たる。PRの差分が1行であることは運営者が目で確かめ、誤ったIDは`recovery cd running`と`recovery cd stopped`が見つける(下の「保全とCDの判定」)。
- プレビューのプロジェクトのIDも同様に、`[remotes.preview]`の`project_id`の1か所に置く。プレビューDBの同期(`sync-preview-db.yml`)が`recovery/scripts/project-ref.py preview`で読み、`プレビューのプロジェクト: <ID>`を記録に出して`supabase link`する。
- このほかに本番のIDを持つのは、Vercelの本番の環境変数`NEXT_PUBLIC_SUPABASE_URL`(と、プロジェクトに属する`NEXT_PUBLIC_SUPABASE_ANON_KEY`)と、Googleの本番のクライアントの戻り先である。Vercelの変数を保存する時点を公開の境目にしているため、`config.toml`から自動では決めない。切り替えの間、Googleの戻り先には旧と新の2件が並び、旧本番の後始末で旧を除く。

### 停止の仕組み

アプリの配信(Vercel)を止めても、端末にキャッシュしたアプリがSupabaseへ直接接続するため、本番は止まらない。
利用者向けの接続を止めるには、SupabaseのData APIを無効にする。
Data APIを無効にすると、表の読み取りとRPCは、HTTP 503で本文の`code`が`PGRST002`の応答になる。
認証の入口(`/auth/v1/`)は、Data APIを無効にしても応答する。

認証の入口は、新しい形式の公開キー(`sb_publishable_`)を全て削除して止める。
削除したキーへの要求は、認証の入口もData APIも、HTTP 401で、本文に`code`と`error_code`が無く、`message`が`Unregistered API key`の応答になる。
アプリは配信に埋め込まれた公開キーだけを使うため、Secret keyと旧形式のキーは操作しない。
保証するのは、アプリの公開キーが拒否されることと、新しい形式の公開キーが残っていないことまでである。Authの他の経路(秘密の鍵と旧形式のキーでの要求)、送信済みのメールの認証コードとリンク、発行済みのJWTは止めない。

- 認証の入口は、[03_stop.md](procedures/03_stop.md)の3の条件に当たる場合だけ止める。当たらない場合に止めないのは、Data APIが止まっていれば記録を読み書きできず、認証の変更は同じDBに入るためである。
- 認証のデータを書き換える時と新しいプロジェクトの土台には、認証の入口を止めた後の保全を使う。
- 公開キーを削除するとData APIへの要求も鍵の拒否で返り、Data APIの状態を応答で見分けられない。そのため、Data APIの停止を確かめてから削除する。削除している間のData APIの停止は、ダッシュボードの表示で確かめる。
- `supabase/config.toml`は`[api]`の`enabled`を書かないため、CDの`config push`はData APIの有効・無効を変えない(CLI v3.1.0)。止めるのも戻すのもダッシュボードで行う。本番のData APIが無効の間は、CDの`config push`がAPIの設定を書けず(`Remote API config has ... differences config push cannot write`、`the Data API is disabled on the project`)、公開するスキーマなども送られない。そのため、有効にした後に公開するスキーマを確かめる。
- 応答で区別できない場合が残る。Data APIが有効でも、PostgRESTがスキーマを読み込めない間は同じ503と`PGRST002`を返し、DBが読めれば停止と判定する。書き戻し、再開、公開、一時停止の直前の確かめで、回復した応答(`42501`)は不合格になる。

### 公開キーの交換と端末

- アプリは、配信のビルドに埋め込まれた`NEXT_PUBLIC_SUPABASE_URL`と`NEXT_PUBLIC_SUPABASE_ANON_KEY`で接続する。公開キーか接続先を替えた時は、Vercelの変数を替えて、Build Cacheを使わずに配信し直す。
- 開いたままの画面と、端末に残った前の版のアプリは、前の公開キーと接続先を使い続けることがあり、その要求は拒否されてサインアウトの状態になることがある。そのため、公開キーか接続先が替わった再開では、アプリのタブとホーム画面のアプリを全て閉じて開き直し、サインインし直すよう告知する。
- サインアウトしても未送信の記録は端末に残り、同じ利用者でサインインし直すと送られる(`docs/features/rounds/sync/design.md`)。告知で端末のサイトのデータを消すよう求めない([利用者への告知](#利用者への告知))のは、このためである。
- 確認用アカウントでの登録と読み取りが、配信中のアプリの新しいキーの確かめになるのは、ほかの公開キーが全て削除され、有効な公開キーが新しい1件の場合である。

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
Vaultは空の確認と復元の対象外のため、復元の前に新しいプロジェクトのVaultへ登録してよい。

### クライアントの再同期

同期の世代(表`sync_generation`の1行の`generation`)の値を変えると、端末は持っているサーバーの記録の写しを取り直し、未送信の記録を送る。
仕様は[`docs/features/rounds/sync/design.md`](../docs/features/rounds/sync/design.md)にある。

- 置くのは`recovery resync prod`と`recovery resync new`で、置く文は`recovery/scripts/lib/data.sh`の`resync`にある(`sync_generation`に新しい値を入れ、行があれば置き換える)。
- 旧本番の修復では、書き戻しと再開の前の確かめの後に置く。書き戻しで`revision`が戻った対象も、端末に取り込み直させる。
- 新しいプロジェクトでは、CDで取得の後のmigrationを当てた後に置き、同時にセッションとリフレッシュトークンを消す(復元した前のセッションを使わせない)。

### 利用者への告知

アプリのお知らせを使う。お知らせはアプリのビルドに同梱するため、DBと認証を使わず、止めている間も出る。お知らせの形、置き場、書き方の規則は`docs/features/app/notice/design.md`に従い、復旧の文書は形式を決めない。

- 告知は、重要度と恒久性を、告知ごとに利用者への影響で決める。恒久は、利用に影響する状態が続き、開くたびに知る必要がある間、一時は、一度知れば足りる内容である。復旧の告知の種類は次のとおりである。

  | 種類 | 重要度 | 恒久性 | 理由 |
  | --- | --- | --- | --- |
  | 停止(止めたこと、本番が消えたこと) | 重要 | 恒久 | 利用できない状態が続く間、開くたびに知る必要がある |
  | 再開 | 重要 | 一時 | 一度知れば足りる |
  | 戻せないこと(失われた範囲) | 重要 | 一時 | 一度知れば足りる |

- 復旧は、自分が出したお知らせだけを足し、消す。ほかのお知らせは変えない。出したときの`publishedAt`を障害対応記録([incident-record.md](incident-record.md))に残し、消すときは同じ`publishedAt`の記述だけを消す。再開の告知を出すときは、同じPRで停止の記述を消す。出し方は[01_triage.md](procedures/01_triage.md)の「告知を出す時」にある。
- 告知は、アプリのビルドに入るため、PRのマージ、配信、端末のアプリの更新を経て届く。開いたままのアプリと、更新が遅れる端末には、画面を移る、または開き直すまで、遅れて届く。
- どの告知でも、端末のサイトのデータを消すよう求めない([公開キーの交換と端末](#公開キーの交換と端末))。認証の入口を止められていない場合は、サインインできないとは断定しない。端末にだけ残っていた記録の消失は、実際に該当する場合に限って伝える。
- 開き直しとサインインし直しの文([公開キーの交換と端末](#公開キーの交換と端末))と、それを使う条件は、再開の告知の操作([05_resume.md](procedures/05_resume.md)の4-6、[06_switch.md](procedures/06_switch.md)の7-4)にある。

## 確認のスクリプトの仕組み

`recovery/scripts/check-recovery.sh`と、それが読むSQLの判定の規則を定める。復旧用のシェルの操作(`recovery stopped`など)がこのスクリプトを呼ぶ。

- 確認だけを行い、復旧の操作(停止、復元、書き戻し、切り替え、再開)はしない。
- DBの確かめは、読み取り専用のトランザクション(`begin transaction read only`)で行い、終わりは`rollback`にする。読み取り専用のトランザクションでは一時的な表と関数も作れないため、結果は`DO`の中の`raise notice`で出す。
- `service_role`などの秘密の鍵は使わない。HTTPの要求は公開キー(`SUPABASE_ANON_KEY`)を`apikey`ヘッダーだけで送り(Supabaseの指定に従い、`Authorization: Bearer`には入れない)、DBへは運営者の接続(`TARGET_URL`と`PGPASSWORD`)で読む。利用者のサインインのトークンは要らない。
- 出力は1項目1行の`<判定>\t<項目>\t<理由>`と、最後の件数の行である。判定は「合格」「不合格」「判定できない」のいずれかで、合格は条件を満たすと確かめられた場合だけにする。終了コードは、不合格があれば1、不合格が無く判定できないがあれば2、全て合格なら0で、入力の不備も2になる。
- スクリプトで確かめない項目は「手作業」として出し、判定と終了コードに数えない。認証サービスが利用者を読めることと認証の設定がこれに当たる(利用者の一覧を読む口は`service_role`の鍵が要り、公開キーで読める認証の設定は一部だけのため)。手順の[再開の前の確かめ](procedures/05_resume.md)の画面の確かめで行う。
- 出力には、キー、接続文字列、Vaultの値、利用者と記録のIDを出さない。

| ファイル | 役割 |
| --- | --- |
| `recovery/scripts/check-recovery.sh` | 入口。サブコマンド`stopped`、`resumed`、`deletions`、`pre-resume` |
| `recovery/scripts/check-deletions.sql` | アカウント削除ログの利用者の行(`auth.users`)と認証手段(`auth.identities`)がないこと |
| `recovery/scripts/check-pre-resume.sql` | 再開の前の確認のDBの項目: 権限(確かめる記録と利用者を選び、利用者の権限に切り替えて読む)と、アカウント削除ログの送り先(Vaultの2件) |
| `recovery/scripts/check-writeback.sql` | 書き戻しの検出。書き戻しのトランザクションの中で、確定の前に読む |

判定の規則:

| 項目 | 合格 | 不合格 | 判定できない |
| --- | --- | --- | --- |
| Data APIの表(`rounds`の読み取り)とRPC(`readable_round_ids`)(`stopped`) | Data APIの停止の応答(HTTP 503、`code`が`PGRST002`)で、同時にDBへの読み取り専用の接続(`select 1`)が成功した | 2xx(要求が通った)。`42501`かPostgRESTのエラー(要求がData APIかDBに届いた) | DBに接続できない(DBの障害でも同じ応答になるため)。公開キーの拒否の応答(Data APIは画面で確かめる)。接続の失敗、TLSの失敗、時間切れ(既定15秒)、そのほかの5xxと想定外の応答 |
| 認証の入口(`stopped --auth`。`/auth/v1/settings`) | 公開キーの拒否の応答(HTTP 401、`code`と`error_code`が無く`message`が`Unregistered API key`)で、同じキーで稼働を確かめたこと(環境変数`CHECK_AUTH_KEY_VERIFIED=1`)が渡された | 2xx | 稼働を確かめたことが渡されていない。そのほかはData APIと同じ |
| 再開(`resumed`) | 表とRPCが`42501`、認証の入口が2xx、存在しないスキーマを指定した要求(`Accept-Profile: x_schema_check`)が`PGRST106`で、`hint`が`Only the following schemas are exposed: public` | 表かRPCが2xx。`hint`に`public`以外のスキーマがある | 停止の応答、公開キーの拒否(出力が示す)、そのほかの応答。1回だけ判定し、やり直しは呼び出し側が行う |
| アカウント削除ログの利用者 | `auth.users`と`auth.identities`の件数がどちらも0 | どちらかが1以上 | 一覧の形の誤り(利用者IDの形でない行)、接続の失敗、SQLの失敗 |
| `revision`と変更履歴の最大 | 範囲のラウンドに属するラウンド、距離、矢の全ての行で、`revision`がその対象の変更履歴の`revision`の最大と等しい | 等しくない行がある(件数を出す) | 範囲の一時表`pg_temp.writeback_rounds`がない、SQLの失敗 |
| 所有者のいないラウンドと管理者のいないチーム | `round_owners`のないラウンドと、管理者(`admin`)のメンバーのないチームが、DB全体で0 | 1以上 | SQLの失敗 |
| 権限(`pre-resume`) | 論理削除されていない記録とその持ち主、持ち主とも持ち主のチームのメンバーとも違う利用者を、読み取り専用のトランザクションの中で選ぶ。持ち主の権限でその記録を1件読め、選んだ利用者は0件、`anon`は権限の拒否。読めない利用者がいなければ、その部分は「該当なし」で、持ち主と`anon`で判定する。記録が無ければ「該当なし」で合格 | どれかが違う | SQLの失敗 |
| アカウント削除ログの送り先(`pre-resume`) | Vaultに2件があり、送り先が`--endpoint`の値と一致し(末尾の`/`の有無だけは同じとみなす)、鍵が空でない。送り先へ要求は送らない | 送り先が`--endpoint`と違う(`disabled`、別のURLを含む)、鍵が空、どちらかがない | `--endpoint`がないか`https://`で始まらない、Vaultを読めない、SQLの失敗 |
| Data APIの状態(`pre-resume --old`) | 表とRPCの`stopped`と同じ | 同じ | 同じ |
| Data APIの状態(`pre-resume --new`) | 匿名の`rounds`の読み取りが`42501`で拒否される(Data APIが有効で、DBの権限で拒否) | 2xx、または停止の応答(止まったまま) | 表とRPCの判定できないと同じ |
| 公開するスキーマ(`pre-resume --new`) | `resumed`と同じ要求で、`hint`が`public`だけ | `hint`に`public`以外のスキーマがある | そのほかの応答 |

停止の応答の見分け方:

- 合格にするのは、Data APIと認証の入口のそれぞれについて、止めた時にSupabaseが返す応答の形(HTTPの状態と、本文のエラーの識別子か文言の組)と一致した場合だけにする。形はスクリプトの中の入口ごとの定数として持つ。Supabaseが形を変えると「判定できない」になり、合格にはならない。
- 公開キーの拒否は、Data APIの項目では合格にしない。誤ったキーでも同じ応答になるため、認証の入口の項目も、同じキーで稼働を確かめた場合だけ合格にする。
- 応答の相手がSupabaseであることは、`SUPABASE_URL`へのTLSの接続で、証明書を検証して確かめる(`curl`の既定。`--insecure`を使わない)。

`check-writeback.sql`は読むだけで、不合格か判定できないがあれば`raise exception`でトランザクションを失敗させる。失敗したトランザクションは確定できない。書き戻しの操作(`recovery writeback`)は、事案のSQLのファイルと`check-writeback.sql`を1つのトランザクションで実行する。

## 復旧用のシェルの仕組み

手順の端末の操作は、復旧用のシェルの`recovery`の各操作で行う。
同じ処理を1か所に置き、秘密を画面と履歴に出さず、接続先を照合し、合否を`OK`か`NG`の1行で出すためである。

| ファイル | 役割 |
| --- | --- |
| `recovery/scripts/shell.sh` | `source`で読む入口。安全な状態(履歴とトレースを止め、`umask 077`)、`PATH`(`node_modules/.bin`、`~/.local/aws-cli/bin`)、AWS CLIの環境変数、操作の入口と操作の一覧、値の入力と検査、接続先の選択と照合、状態ファイル、道具の確認 |
| `recovery/scripts/lib/github.sh` | GitHubの操作: 実行の待ち、保全、CDの起動と記録の判定、1行を変えるPRの作成からマージまで、切り替えと戻し、告知 |
| `recovery/scripts/lib/data.sh` | R2とDBの操作: バックアップの一覧、取得と展開、アカウント削除ログの取得と比較、復元、版合わせ、Vault、再同期、`sql`、書き戻し、一時DB、片付け |
| `recovery/scripts/project-ref.py` | [本番の接続先](#本番の接続先)の読み出し。ワークフローと共用する |

- 操作の一覧は`shell.sh`の振り分けの表の1か所にあり、操作の入口の`--list`がそれを出す。CIはこの一覧と、手順書に書いた`recovery`の操作を照合する。
- 秘密(DBのパスワード、R2の値、`age`の秘密鍵、Vaultの値)は、exportしないシェルの変数か関数のローカルの変数にだけ置き、引数、画面、ファイル、履歴に出さない。子のプロセスへは、環境変数(`PGPASSWORD`など)かプロセス置換で、その呼び出しの間だけ渡す。公開キーとURLは秘密として扱わないが、記録には書かない。
- 作業ディレクトリはクローンの`.recovery-work/`(700。`.gitignore`にある)で、取得、展開、アカウント削除ログの一覧、migrationの準備、比べたファイル、状態ファイル`state`を置く。この外のファイルは作らず消さない。
- 状態ファイルは、秘密でない進み具合(本番、新しいプロジェクト、前の新しいプロジェクト、使うのをやめた新しいプロジェクト、最初の旧本番のID、止まり始めの時刻、稼働を確かめた公開キーのSHA-256、認証の入口を止めたと判定した時刻か前提なしで公開キーの拒否を見た時刻、保全の実行と名前、土台と修復の元の名前、復元、再同期、Vaultの完了、CDの実行、Googleに足したURL)を`KEY=value`で持つ。読む時は実行せず解析する。新しいプロジェクトに対する完了は、値にそのプロジェクトのIDを持ち、今の新しいプロジェクトのIDと同じ時だけ済みとみなす(作り直したプロジェクトで前の完了を使わない)。
- `recovery sql local`は書き込める(捨てる前提の一時DB)。`recovery sql prod`と`recovery sql base`は読み取り専用で、本番と土台への書き込みは`recovery writeback`だけで行う。
- 各操作は、パイプの途中を含めて失敗を後続へ伝え、最後に`OK <内容>`か`NG <理由>`を1行出す。秘密を含む失敗の詳細は出さない。書き込みか外部の起動を含む操作は、やり直しても二重にしないか、止まる。

値の入力:

- 各操作は、足りない値だけを順に尋ね、形の違う値だけを尋ね直す。パスワードの認証の失敗は、パスワードだけを尋ね直す。
- 公開キーとWorkerのURLは入力が見え、接続文字列、パスワード、R2の値、`age`の秘密鍵は見えない(接続文字列には実のパスワードが混じりうるため)。秘密でない値と空白を含まない秘密は、前後の空白、NBSP、全角の空白、貼り付けの制御の文字を除く。DBのパスワードは除かない。不合格は理由の種類だけを示し、値は出さない。
- 接続文字列は、Session pooler(`postgres.<ID>`、`*.pooler.supabase.com:5432/postgres`)だけを受け、実のパスワードの入ったものを拒み、`sslmode=require`を付ける。本番は接続文字列のIDが本番と完全に一致すること、新しいプロジェクトはIDを取り出して本番とプレビューのIDを拒むことを確かめる。受け付けた接続文字列は秘密でない部分(ユーザー名、ホスト)を表示する。Direct connectionは使わない。
- R2の接続先は`gh variable get BACKUP_R2_ENDPOINT`で得る。一時DBは、公開先を`127.0.0.1`に限るDockerのネットワークで作る。

保全とCDの判定:

- `recovery stopped`は、合格した時に、止まり始めの時刻が無ければ記録する。稼働の応答で記録を外し、`recovery resumed`の呼び出しでは、認証の入口を止めた時刻の記録とともに外す(Data APIをオンにした後に呼ぶため)。公開キーの拒否で判定できない時は、画面の確かめの`yes`で記録する。
- `recovery backup`が使い回すのは、止まり始めの時刻と認証の入口を止めた時刻の両方より後に起動した手動の`Backup`の実行だけで、無ければmainを指定して新しく起動する。止め直した後と認証の入口を止めた後は、新しく取ることになる。
- `recovery cd stopped`と`recovery cd running`が判定するのは、止まり始めより後に動いた`cd.yml`の実行のうち、mainの先頭のコミットで動いた最新のものである。期待するIDは、mainの`config.toml`の本番のIDが状態の本番と同じならそのID、違う時は、状態の新しいプロジェクトなら切り替え(`running`だけ)、最初の旧本番なら戻し(`stopped`だけ)として期待し、どちらでもなければCDを待たずに`NG`にする。記録の`本番のプロジェクト: <ID>`が期待するIDであること、`Loading config override: [remotes.production]`、実行全体の成功(migrationの適用の段を含む)を確かめ、止めている時は`cannot write`と`the Data API is disabled on the project`、稼働している時は`Remote API config is up to date.`か`Would update API service with:`を確かめる。これらの文言はSupabase CLI 3.1.0の記録による。
- 切り替えと戻しの判定に合格した時に、状態の本番を更新する。切り替えでは最初の旧本番を記録し、GoogleのクライアントのIDと戻り先に足すURLを表示し、戻しでは足したURLを表示する。旧本番のIDは障害対応記録にも書き(状態ファイルは後始末で消える)、旧本番の後始末はそれで対象を確かめる。
- `recovery abort-new`は、中止した時に新しいプロジェクトを使うのをやめたものとして記録し、以後の書き戻し、`recovery sql base`、`recovery vault copy`の写し元にしない。mainの本番のIDが新しいプロジェクトのままなら`NG`(先に戻しのPRと`recovery cd stopped`)。
- `recovery vault copy`の写し元は、シェルが値を持っていればその値、無ければ、最初は旧本番、作り直しでは前の新しいプロジェクト(`recovery input new`が別のIDを受けた時に記録する前のID。接続文字列が無ければ尋ねる)である。旧本番は一時停止の後は読めないため、作り直しでは読まない。そのため、作り直しでは前の新しいプロジェクトを`vault copy`の後に削除する。
- `recovery vault new-key`は、作った鍵を`npx wrangler@4 secret put authKey`へ標準入力で渡してから、新しいプロジェクトのVaultへ登録する。

## CIでの検証

CIの`DB Test`のジョブ(`.github/workflows/ci.yml`)が、ローカルのSupabaseで次の順に確かめる。手順書などの文書の正しさは確かめない。

| テスト | 確かめること |
| --- | --- |
| `recovery/tests/verify-checks.sh` | 確認のスクリプトの合格、不合格、判定できないの各場合 |
| `recovery/tests/verify-restore.sh` | 取得と復元 |
| `recovery/tests/verify-tools.sh` | 接続先の読み出しと、復旧用のシェルの各操作(GitHub、R2、Supabase CLI、Dockerは偽物。端末に固有の性質は擬似端末で確かめる) |

CIで作れないもの(本番のData APIと認証の入口の応答、本番の接続の形、実際のGitHub、R2、Vercel、Cloudflareでの動き)は、確かめられない。

## 運用

設定の一覧、運営者が持っておく物、復旧の時に作って消す物、定期確認と復旧訓練、変更するときの見直しを定める。平常時に読む。

### 設定一覧

| 置き場所 | 設定 |
| --- | --- |
| GitHub Secrets | `BACKUP_R2_ACCESS_KEY_ID`、`BACKUP_R2_SECRET_ACCESS_KEY`、`BACKUP_HEALTHCHECK_PING_URL`と、`cd.yml`が参照する認証の秘密 |
| GitHub Variables | `BACKUP_R2_ENDPOINT`、`BACKUP_R2_BUCKET`、`BACKUP_AGE_RECIPIENT`(`age`の公開鍵)、`GOOGLE_OAUTH_PROD_CLIENT_ID` |
| `apps/account-deletion-log/wrangler.toml` | `[vars]`の法定記録専用の`age`の公開鍵。置き場所はここだけで、`BACKUP_AGE_RECIPIENT`とは別の値。秘密ではない |
| Cloudflare R2の画面 | `provision-records/`のライフサイクルとバケットロック(どちらも1096日)。設定した後に画面で読み戻して確かめる。日次の検査は、1097日(ライフサイクルの日数に`backups/`、`deletions/`と同じ1日を足した値)を過ぎて残る物を失敗にする |
| `supabase/config.toml` | `[remotes.production]`の本番の接続先(`project_id`。CD、毎日のバックアップ、復旧用のシェルが読む唯一の置き場所。[本番の接続先](#本番の接続先))と認証の設定 |
| 本番のVault | `account_deletion_log_endpoint`(WorkerのURL)、`account_deletion_log_key`(Workerの秘密`authKey`と同じ値) |
| Vercelの本番の環境変数 | `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`(本番の公開キー。通常は名前`default`の1件) |
| Googleの管理画面 | 本番のクライアントの戻り先(`https://<プロジェクトID>.supabase.co/auth/v1/callback`) |

### 運営者が持っておく物

| 物 | 置き場所 |
| --- | --- |
| `age`の秘密鍵 | 運営者の手元の2か所 |
| 法定記録専用の`age`の秘密鍵 | 運営者が保管する。失うと、`provision-records/`の法定記録を復号できない。鍵を交換するなら、交換前の秘密鍵を、それで暗号化した最後の記録から1096日を過ぎるまで残す |
| 本番のDBのパスワード | 運営者の保管先。新しいプロジェクトへ切り替えた時は、そのプロジェクトのパスワードにする |
| 管理の権限 | GitHub、Supabase、Vercel、Google、Cloudflareの、本番を管理できるアカウント |
| 復旧に使う端末 | AIMSのクローンがあり、`recovery start`の道具の確認が合格する端末 |

### 復旧の時に作り、終えたら消す物

| 物 | 作る所 | 消す所 |
| --- | --- | --- |
| R2の読み取り用トークン(オブジェクトの読み取りだけ、`aims-backup`だけ) | [02_prepare.md](procedures/02_prepare.md)の4 | [07_aftercare.md](procedures/07_aftercare.md)の2 |
| 確認用アカウントと、その記録 | 確かめる操作の所(作る前に、削除しても削除ログが残ることを示す) | [07_aftercare.md](procedures/07_aftercare.md)の1 |
| wranglerのログイン | [06_switch.md](procedures/06_switch.md)の2′ | [07_aftercare.md](procedures/07_aftercare.md)の2 |
| 作業ディレクトリ(`.recovery-work/`)と一時DB | 復旧用のシェル | [07_aftercare.md](procedures/07_aftercare.md)の2 |
| 新しい本番のプロジェクト | [06_switch.md](procedures/06_switch.md)の1(名前の決まりも同じ所) | 残す(中止した時は削除する) |
| 切り替えた後の旧本番 | - | [07_aftercare.md](procedures/07_aftercare.md)の4(新しい本番の定期のバックアップの成功と、障害の時点のデータの調査の終わりの後) |

### 定期確認と復旧訓練

| 確認項目 | タイミング |
| --- | --- |
| Healthchecks.ioのチェックがupで、R2の`backups/`に毎日のバックアップがある | 毎日(失敗と未実行は通知が届く) |
| CDのmigrationと`config push`が成功している | `supabase/`の変更をmainへ入れるたび |
| 本番で、メールとGoogleのサインインが通る | 普段の利用のたび |
| 復旧に使う端末で、`recovery start`の道具の確認が合格する | 復旧訓練の時と、端末のOSか道具を更新した時 |

復元処理、バックアップの形式、認証設定、手順書、確認のスクリプト、復旧用のシェル、本番での接続の仕方、または`recovery/`の外に置く仕組み(取得と反映のワークフロー、取得のアクション、アカウント削除ログのWorker、`supabase/`。[README.md](README.md)の関連ファイルの表)を変更したときは、CI(`recovery/tests/`)で部品と手順書の一致を確かめ、変えた段階を次の復旧訓練で通す。
復旧訓練では、手順書の各経路(中止と、公開の後に合格しない時を含む)を、いずれかの訓練で通す。
実際の本番データを使う訓練では、利用者に影響する操作と検証環境の区別を明確にし、安全な復元先を使用する。

### 変更するときの見直し

変更のときは、次を行う。

- migration、ワークフロー、復旧用のシェルを変えたら、手順書と部品が食い違っていないか(手順書に書いた`recovery`の操作とリンク先を含む)を見る。
- Supabase CLIの版を上げるときは、`config.toml`が書かない`api.enabled`を`config push`が書かないことを、リリースノートか、次の復旧訓練の停止中にCDを手で実行して確かめる。あわせて、CDの記録の判定が頼る文言([復旧用のシェルの仕組み](#復旧用のシェルの仕組み))と、テストの記録の写しを見直す。
- 復元の処理、依存する表、`purge_account`を変えるときは、保持中のバックアップの構造でも、空の確認と復元が成り立つことを確かめる。
- 法定記録の期限削除の予約(`pg_cron`)は、復元先(一時DBと、復旧で作る新しいプロジェクト)にも、migrationで入る。復元の処理は表を排他ロックした1つのトランザクションで行うため、その間は仕事が待つ。復元の後に動くと、3年を過ぎた登録を完了していない利用者が消え、本番の土台との比較に差として出ることがある。対象は記録を持たない利用者だけで、本番でも同じ日に消える。止めている本番でも動くが、同じ理由で害は無い。
- 削除の処理かチームの管理者の規則を変えるときは、`recovery/scripts/apply-deletions.sql`の規則を見直す。
- 公式の的やプリセットの行を追加・変更するmigrationを足すときは、`recovery/scripts/check-empty.sql`の固定のIDと親子の組に足す。保持中のバックアップの復元に要る旧IDと組は消さない。
