# 障害対応の入口

AIMSの本番で障害が起きた時に、最初に開く。
障害を切り分けて経路を選び、経路ごとの手順へ進む。

## 読み方

- 番号の太字の行が操作で、下に種類名を付けた詳細(条件、注意、場所、値、内容、コマンド、合格、うまくいかない時)を置く。該当しない種類は書かない。
- 「端末」は復旧用のシェル([02_prepare.md](02_prepare.md))、「画面」はダッシュボードやブラウザである。
- 端末の操作は、復旧用のシェルの`recovery`の操作の1行で、合否は出力の最後の`OK`か`NG`の1行で決まる。`NG`の行は理由と次に行うことを示す。
- 【戻せない】が付く操作は元に戻せない。注意を読んでから行う。
- 画面の経路の「本番」「新しいプロジェクト」「旧本番」「プレビュー」は、`recovery refs`が示すIDのプロジェクトである。ダッシュボードのURLの`/project/<ID>`で照合して開き、名前では選ばない。
- 「うまくいかない時」は、その操作が合格しなかった時だけ読む。
- `recovery cd stopped --dispatch`か`recovery cd running --dispatch`が「このコミットのCDは起動済みです」の`NG`で、その実行が一時的な理由(GitHubやSupabaseの障害など)で失敗していた時は、GitHub > リポジトリ > Actions の`CD`の、その実行を開いて失敗したジョブを再実行し、終わってから`--dispatch`を付けずに同じ操作をやり直す。
- 「03_stop.md 2〜4」は、[03_stop.md](03_stop.md)の操作2から4を指す。別の手順へ移る指示が無ければ、合格したら次の操作へ進む。
- 対応を始めたら、[障害対応記録](../incident-record.md)に時刻、判断、結果を残す。記録に秘密(接続文字列、パスワード、キー、Vaultの値)、利用者のID、コマンドの出力の全文を残さない。

## 全体像

1. 症状を確かめ、止めるかを決める(下の[障害の切り分け](#障害の切り分け)の1)。止める時は[03_stop.md](03_stop.md)。
2. 障害箇所、データと権限への影響、破損の範囲と時点を調べる(切り分けの2〜4)。
3. 経路の表で経路を選ぶ(切り分けの5)。
4. 経路の手順を行う。経路の手順は、終わると[07_aftercare.md](07_aftercare.md)へ進む。端末は[02_prepare.md](02_prepare.md)で用意し、破損範囲は[04_repair.md](04_repair.md)で直す。ファイルの一覧は[README.md](../README.md)の構成の表にある。

## 障害の切り分け

被害拡大のおそれが分かった時点で、残りの調査を待たずに止める。
本番のプロジェクトの消失が分かった時点で、残りの調査を飛ばして5へ進む。
確かめられない項目を正常と扱わない。

### 1. 症状を確かめ、止めるかを決める

1. **画面: 症状を確かめる**
   - 内容: 異常に気付いた時刻、最後に正常だった時刻、画面のURL、操作、エラー表示、影響を受ける利用者と記録を確かめる。報告者には、分かる範囲で利用者のID、ラウンドのID、端末とブラウザ、通信状況、他の端末でも起きるかを尋ねる。パスワードや認証のトークンは求めない。

2. **止めるかを次の表で決める**
   - 内容: 報告と既に得たログで決める。重大な被害が疑われる場合は、再現や原因の特定を待たない。

     | 症状・状況 | 対応 |
     | --- | --- |
     | 権限のない記録の閲覧・変更、認証の不正利用、秘密の漏えいが疑われる | 直ちに止める |
     | 意図しない変更・削除が続いている、または原因が稼働中の処理に残っている可能性がある | 直ちに止める |
     | 過去のデータ破損で、原因の経路が既に断たれ、被害拡大のおそれがないと確かめられる | 稼働を続けて調べる。修復の前に止める |
     | 読み込み・サインインの失敗、画面表示の異常など、データや権限への影響を示す情報がない | 稼働したまま切り分ける。重大な被害を示す情報が分かったら止める |
     | 重大な被害の可能性があり、拡大しないと判断できない | 止めて調べる |

   - 止める時: [03_stop.md](03_stop.md)の1から行い、終えたらこの切り分けの2へ進む。止める操作で漏えいや破損を抑えられなければ、追加の遮断を優先する。
   - 止めない時: 止めない理由を記録して2へ進む。稼働中は、2で必要な確認だけを行う。

### 2. 障害箇所を特定する

1. **症状に当たる確認を次の表で上から行う**
   - 注意: 止めた後は、止めるのをやめて再現を確かめることはしない。障害が報告されていることだけで原因を決めず、時刻、サービス、症状が合うかを確かめる。複数の症状があれば、関わる確認を全て行う。
   - 内容:

     | 確認対象 | 確かめ方 | 結果と次 |
     | --- | --- | --- |
     | 配信 | `https://aims-archery.com`を開く。Vercel > `aims-archery.com`のプロジェクトで、本番の配信の状態と時刻、Build LogsとRuntime Logs、ドメインの設定を見る | 画面が開かず配信やドメインに異常があれば、その設定と配信を調べる。画面が開いても、DBと認証が正常とは限らない |
     | 外部サービス | [Vercel Status](https://www.vercel-status.com/)、[Supabase Status](https://status.supabase.com/)で時刻、機能、リージョンを見る。認証メール、Google、Turnstileだけの異常は、そのサービスの状況とログも見る | 症状と合う障害なら[稼働したまま対処する](#稼働したまま対処する)。データの異常があれば調べ続ける |
     | Supabaseのプロジェクト | 正しい組織のダッシュボードで、本番のIDのプロジェクトを探す。IDは`supabase/config.toml`の`[remotes.production]`の`project_id`(GitHubのリポジトリの画面でも読める) | 稼働中なら次の行へ。一時停止なら[稼働したまま対処する](#稼働したまま対処する)。表示されなければ、権限、組織、IDの誤り、管理画面の障害を除き、要ればSupabaseへ問い合わせて消失を確かめる。消失が分かったら5へ |
     | 接続先とDB | 端末: [02_prepare.md](02_prepare.md)の1〜3(`recovery input prod`が接続文字列のIDを本番と照合し、読み取りで接続を確かめる)。画面: Vercel > `aims-archery.com`のプロジェクト > サイドバーの「Environment Variables」で、Productionの`NEXT_PUBLIC_SUPABASE_URL`が本番のIDのURLか見る | 接続できなければ、接続の設定、ネットワークの制限、DBの状態、Supabase > 本番 > Logs のPostgresのログを調べる。接続できないことだけでは、DBの消失や破損と判断しない |
     | Data API | 止めていなければ、ブラウザの開発者ツールのNetworkで、失敗した要求のURL、HTTPの状態、エラーの識別子を見る。Supabase > 本番 > Logs のAPIとPostgresのログと時刻を照合する | 接続先の誤り、Data APIの停止、認証や権限の拒否、RPCの契約の不一致、サーバーのエラーを区別する。要れば3の閲覧権限へ |
     | 認証 | Supabase > 本番 > Logs のAuthのログと、Supabase > 本番 > Authenticationの設定を見る。稼働中で試す必要があれば、確認用アカウントで試す(作る前に: 確認の後に[07_aftercare.md](07_aftercare.md)の1で削除し、削除しても削除ログがR2に最大31日残る) | メールだけならResend、SMTP、認証コード、Turnstile、Googleだけならクライアント、戻り先、認証の設定、両方なら接続先、Authのサービス、フックを調べる。止めた後はログと設定だけで確かめる |
     | クライアント | 同じ利用者とラウンドについて、DBの値(3)、画面の値を比べる | DBの値が正しく画面だけ違えば、同期や表示を調べる。DBの値か権限が異常なら3へ |
     | 変更 | GitHub > リポジトリ > Actions の`CD`の実行の時刻、成否、migrationの適用と、Vercelの本番の配信の時刻とコミットを、障害の時刻と照合する | 時刻の一致は手掛かりで、それだけで原因と決めない。適用の途中の失敗も考える |

### 3. データと権限への影響を確かめる

DBの異常と、正当な変更、権限、端末の未送信の操作を区別する。
重大な異常が見つかるか、被害拡大を否定できなければ、[03_stop.md](03_stop.md)の1から止める。

1. **端末: 対象の記録の状態を読む**
   - 条件: シェルが無ければ、先に[02_prepare.md](02_prepare.md)の1〜3。対象がラウンド以外なら、`docs/erd.md`と対象の機能の設計で、表と主キーを確かめて書き換える。
   - コマンド: `recovery sql prod`(読み取り専用)で開いたpsqlに、次を貼る。

     ```sql
     \set rid '<ラウンドID>'
     begin read only;
     set local statement_timeout = '10s';
     select id, revision, disabled_at from public.rounds where id = :'rid'::uuid;
     select id, revision, disabled_at from public.distances where round_id = :'rid'::uuid;
     select distance_id, end_number, shot_number, shooter_number, score_str, score_int,
            revision, disabled_at from public.shots where round_id = :'rid'::uuid;
     select user_id, shooter_number from public.round_owners where round_id = :'rid'::uuid;
     rollback;
     ```

   - 結果と次:

     | 結果 | 次 |
     | --- | --- |
     | DBの値が報告者の期待と同じ | 2と3で、読み取り権限と端末の状態を調べる |
     | 行が無い、または`disabled_at`がある | 変更履歴、削除の仕様、アカウント削除ログを調べる。正当な削除なら戻さない |
     | 値が期待と違う | 変更履歴でその変更が正当かを確かめる。報告者の記憶だけで破損と判断しない |

2. **画面: 報告者の端末の未送信の操作を確かめる**
   - 注意: 端末のサイトのデータを消させない。調べるために操作を送り直させない。
   - 内容: AIMSは楽観的UIとIndexedDBの操作の列を使い、端末に出た値がDBに確定していないことがある。報告者の端末で、開発者ツールのNetworkとConsole、ApplicationのIndexedDB(`aims-sync`の`ops`と`bases`)を必要な範囲だけ見る。未送信、再試行中、確定済みでベースに未反映の操作を区別し、応答の`applied`、`reason`、`rejected_fields`(ある場合)、`revision`を見る。`PT403`と`PT422`は拒否、`DISABLED`や`UNFIT`などは仕様で効かない場合がある。同期の仕様は[`docs/features/rounds/sync/design.md`](../../docs/features/rounds/sync/design.md)。

3. **端末: 閲覧権限を確かめる**
   - 条件: 他人の記録が見える、または見えるはずの記録が見えない場合。
   - コマンド: `recovery sql prod`で開いたpsqlに、次を貼る。

     ```sql
     \set rid '<ラウンドID>'
     \set uid '<利用者ID>'
     begin read only;
     set local statement_timeout = '10s';
     select exists(select 1 from public.round_owners
                   where round_id = :'rid'::uuid and user_id = :'uid'::uuid) as is_owner,
            exists(select 1 from public.round_owners ro
                   join public.team_members ot on ot.user_id = ro.user_id
                   join public.team_members mt on mt.team_id = ot.team_id
                   where ro.round_id = :'rid'::uuid and mt.user_id = :'uid'::uuid) as shares_owner_team;
     select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
     set local role authenticated;
     select count(*) from public.rounds where id = :'rid'::uuid;
     select exists(select 1 from public.readable_round_ids() as r(id) where r.id = :'rid'::uuid) as listed;
     rollback;
     ```

   - 合格: ラウンドの持ち主と、持ち主の誰かと同じチームのメンバーは読める。前半の2つがともに偽なら、countが0で`listed`が偽。ラウンドがあり、どちらかが真なら、countが1で`listed`が真。
   - うまくいかない時: 権限のない利用者が読めれば、直ちに[03_stop.md](03_stop.md)の1から止める。結果が正常でも、当時の所属や権限が違った可能性、別の表、RPC、端末のキャッシュの原因は残る。所有と所属の値そのものが意図しない変更でないかも、ログ、バックアップ、報告を合わせて確かめる。ラウンド以外の権限と書き込みは、対象の機能の設計と[`supabase/tests/rls_matrix.sql`](../../supabase/tests/rls_matrix.sql)を基準に、隔離したローカルの環境で確かめる(このテストはデータを書くため、本番では実行しない)。

### 4. 破損の範囲と時点を特定する

破損には、DBの不整合(親の無い行、欠落、管理者のいないチームなど)と、制約に違反しない意図しない変更(運営者のSQLやmigrationの誤り、アプリの不具合など)の両方を含み、扱いは同じである。

1. **端末: 変更履歴と整合性を確かめる**
   - 注意: 全体の確かめは、負荷が問題にならないと確かめるか、一時DB(`recovery sql local`)で行う。一時DBでは、[04_repair.md](04_repair.md)の3で版をそろえた後に行う。
   - 内容: 変更履歴の`revision`は対象ごとの確定の順で、異なる対象の間の順や時刻を示さない。所有者の変更履歴(射手の番号を含む)は`revision`を持たず、`created_at`で並べる。`created_at`はサーバーが受けた時刻で、端末で操作した時刻とは限らない。
   - コマンド: `recovery sql prod`で開いたpsqlに、次の2つを貼る。1つ目は対象のラウンドの変更履歴、2つ目は、ラウンド系の行の`revision`と変更履歴の最大の不一致、所有者のいないラウンド、管理者のいないチームを数える(今のmigrationに対応する)。

     ```sql
     \set rid '<ラウンドID>'
     begin read only;
     set local statement_timeout = '10s';
     select * from public.round_events where round_id = :'rid'::uuid order by revision;
     select * from public.distance_events where round_id = :'rid'::uuid order by distance_id, revision;
     select * from public.shot_events where round_id = :'rid'::uuid order by distance_id, end_number, shot_number, revision;
     select * from public.round_owner_events where round_id = :'rid'::uuid order by created_at;
     rollback;
     ```

     ```sql
     begin read only;
     set local statement_timeout = '15s';
     select 'rounds' as item, count(*) as mismatches from public.rounds r
     where r.revision is distinct from (select max(e.revision) from public.round_events e where e.round_id = r.id)
     union all
     select 'distances', count(*) from public.distances d
     where d.revision is distinct from (select max(e.revision) from public.distance_events e where e.distance_id = d.id)
     union all
     select 'shots', count(*) from public.shots s
     where s.revision is distinct from (select max(e.revision) from public.shot_events e
       where (e.distance_id, e.end_number, e.shot_number) = (s.distance_id, s.end_number, s.shot_number))
     union all
     select 'rounds_without_owner', count(*) from public.rounds r
     where not exists (select 1 from public.round_owners o where o.round_id = r.id)
     union all
     select 'teams_without_admin', count(*) from public.teams t
     where not exists (select 1 from public.team_members m where m.team_id = t.id and m.role = 'admin');
     rollback;
     ```

   - 結果と次: 対象が大きければ、主キー、時刻、件数で絞る。正当な共同編集、論理削除、アカウント削除に伴う変更、拒否された操作を除き、期待する値と履歴を照合する。履歴に無い変更や履歴そのものの破損もあるため、履歴だけを正としない。2つ目は全て0が期待で、0でなければその行の主キーと履歴を調べる。全て0でも、行と履歴が同時に変えられた場合や両方が消えた場合は見つからない。外部キーや業務の制約も事案に応じて確かめる。

2. **範囲と時点を絞る**
   - 内容: 次を順に行う。
     1. 報告された主キー、異常な履歴の時刻、異常が始まった配信、migration、RPCを起点にする。原因の処理がどの表と行を変えうるかを、実装とmigrationで確かめる。
     2. 同じ処理の対象になった他の行と、関わる外部キー、所有者、認証、所属の行を確かめる。ラウンド、距離、矢、所有者(射手の番号を含む)、変更履歴を分け、影響の有無を確かめた行と未確認の行を区別する。
     3. 正常だった最後の証拠と、異常を確かめた最初の証拠を、時刻付きで記録する。履歴の異常が分かった時点と破損が始まった時点が違えば区別する。
     4. 履歴とログだけで決められなければ、`recovery backups`で候補を探す(R2とageの値を入れていなければ、先に[02_prepare.md](02_prepare.md)の4〜5)(取得時刻、種類、利用者数を出す)。内容を調べる要があれば、止めて保全し([03_stop.md](03_stop.md))、候補を[04_repair.md](04_repair.md)の1〜3で一時DBへ復元する(候補ごとに選び直す)。この段階では修復の元を決めない。
     5. 各候補と本番の対象の行、変更履歴、関わる行を、同じ主キーで比べる([04_repair.md](04_repair.md)の4の比べ方)。アカウント削除ログの適用による正当な差と、取得の後の正当な更新は除く。破損の前と確かめられる最新の候補を特定する。取得と取得の間に壊れた場合は、正確な時刻が分からなくても、正常な候補と異常な候補の範囲を記録する。
     6. 範囲は、破損を確実に含む広さで、表、行、列、時点(該当の利用者、チーム、表、列など)で定め、表ごとの主キーの集合として記録する。細かく絞れなければ広げる。一番広い範囲はDB全体である。修復で範囲の外の行を変える要があれば、関わる行も調べて範囲を見直す。範囲の外が正常と確かめられなければ、部分の破損と決めない。範囲が分からないことと、DB全体が壊れていることは区別する。範囲が定まるまで再開しない。

3. **稼働を続けるかを見直す**
   - 条件: データに異常があるが、止めずに調べている場合。
   - 内容: 次を全て確かめる。1つでも確かめられなければ、[03_stop.md](03_stop.md)の1から止める。
     - 異常を起こした処理と接続の経路が特定され、無効にされたか直されたか、再発しない条件を説明できる。
     - 関わるログや変更履歴を時刻を変えて見て、異常な変更が続いていない。正当な利用者の変更と区別できる。
     - 権限の異常、漏えい、他の記録への波及が疑われない。
   - 注意: 短い間に再現しないことだけを安全の根拠にしない。関わる変更や新しい報告があれば見直す。本番への書き戻し、切り替え、止めた状態を前提にした確かめの前には止める。

### 5. 経路を決める

1. **次の表を上から見て、経路を選ぶ**
   - 内容:

     | 状況 | 次 |
     | --- | --- |
     | 本番のプロジェクトが消えた | [06_switch.md](06_switch.md)の1 → 2′ |
     | 止めずに対処でき、データの破損を示す情報が無い | [稼働したまま対処する](#稼働したまま対処する) |
     | 止めていて、データの破損が無く、原因の修正(アプリかDBの定義)を反映する | [05_resume.md](05_resume.md)の2 |
     | 止めていて、外部サービスか設定を直した(反映するものが無い)、または異常が見つからなかった | [05_resume.md](05_resume.md)の3 |
     | 破損範囲を定め、本番の接続と構造が正常で、範囲の外を変えずに直す方法と確かめ方を用意できる | [05_resume.md](05_resume.md)の1 |
     | 破損範囲を定め、本番は残るが、信頼を回復できないか安全に書き戻せない。正常なバックアップから作り直せる見込みがある(部分の破損なら、範囲の外の最新のデータを残せるかも確かめる) | [06_switch.md](06_switch.md)の1 → 2 |
     | 破損の有無、範囲、直せるかを判断できない | 調べ続ける。範囲が定まるまで再開しない。被害拡大を否定できなければ止めたままにする |
     | 戻せない | [復旧できない場合](#復旧できない場合) |

   - 内容(続き): 使うバックアップは、`recovery backups`の一覧に出ること、取得、復号、展開ができること、記録されたコミットからmigrationを準備できること、破損の前の正常なデータを含むこと(本番の消失なら、使える最新の状態であること)が条件で、最後は復元とその確かめが合格して決まる。接続、認証、鍵の問題で候補を確かめられないことと、バックアップが無いことは区別する。
   - 記録: 選んだ経路、判断に使った証拠、未確認の事項。

## 稼働したまま対処する

被害が拡大するおそれが無い場合に、止めずに直す。

1. **原因を次の表で直す**
   - 内容:

     | 原因 | 対処 |
     | --- | --- |
     | 直前の配信の後からアプリの画面が開かない | Vercel > `aims-archery.com`のプロジェクト > サイドバーの「Deployments」で、前の配信に戻す。新しいプロジェクトへ切り替えるより前の配信へは戻さない(切り替え前のプロジェクトへ接続する版のため) |
     | Vercel側の障害 | 復旧を待つ |
     | 配信の設定(ドメイン、環境変数)の誤り | 設定を直す |
     | 配信の障害の原因が分からない | Vercelへ問い合わせ、回答に沿って直す |
     | Supabase側の障害 | 復旧を待つ |
     | 本番のプロジェクトの一時停止 | Supabase > プロジェクト一覧 > 本番 > Resume project。再開できなければSupabaseへ問い合わせる |
     | 接続と認証の設定の誤り | アプリのURLとキー、Vercelの環境変数、プロジェクトの制限、Googleの戻り先を直す |
     | アプリかDBの定義の不具合で、データの破損が無い | 修正のPRをmainへ入れて反映する(アプリはVercelの本番の配信、DBの定義はCDのmigration)。反映が利用者の操作と競合するおそれがあれば、反映の前に[03_stop.md](03_stop.md)の1から止め、[05_resume.md](05_resume.md)の2へ進む |

2. **【戻せない】画面: 確認用アカウントで、サインインと記録の読み取りを確かめる**
   - 注意: AIMSに登録していない、運営者が受信できるメールアドレスで登録する。確認の後に[07_aftercare.md](07_aftercare.md)の1で削除し、削除しても削除ログがR2に最大31日残る。
   - 内容: 開いているプライベートウィンドウを全て閉じてから1つ開き、`https://aims-archery.com`で確認用アカウントを登録し、記録を1件作って読む。閉じる。
   - 合格: 登録、記録の作成、読み取りができる。直した症状が出ない。次は[07_aftercare.md](07_aftercare.md)。
   - うまくいかない時: データの破損が分かったか安全を確かめられなければ、切り分けの3へ戻る。

## 復旧できない場合

- 稼働を続けると被害が拡大するおそれがある、安全を確かめられない、または修復と利用者の操作が競合する場合は、止めたままにする。
- 原因と破損範囲を調べ、復旧できる方法を検討する。原因が未確定でも安全な利用を確かめられれば、[05_resume.md](05_resume.md)の3から再開する。
- データを戻せなければ、失われた範囲と戻せないことを、下の「告知を出す時」で告知する。安全を確かめられない環境は公開しない。
- 止めたまま作業を終える時は、[07_aftercare.md](07_aftercare.md)の2(作業のデータと一時的な権限の片付け)を行う。
- 再開の後に異常が起きたら、この切り分けの1からやり直す。

## 告知を出す時

各手順の告知の操作と、告知の取り下げから呼ばれる。復旧以外の通常のお知らせにも同じ手順を使う。お知らせの形、置き場、書き方の規則は`docs/features/app/notice/design.md`に従う。本文には、状況、影響、次の連絡を書く(共通の注意は[利用者への告知](../mechanism.md#利用者への告知))。

呼び出し側は、次を渡す。

- 操作: 出す、消す。
- 出す時は、告知の種類(復旧は[利用者への告知](../mechanism.md#利用者への告知)の表)と本文。
- 消す時は、消す記述の`publishedAt`(復旧は障害対応記録に残した値)。

重要度と恒久性は、通常のお知らせでも、利用者への影響で決める。重要度は、利用者が知らないと困るなら重要、そうでなければ通常とする。恒久性は、利用に影響する状態が続き、開くたびに知る必要がある間は恒久、一度知れば足りる内容は一時とし、重要度から決めない。

1. **画面: `notices.ts`を変えるPRを作り、マージする**
   - 場所: GitHub > リポジトリ > `apps/web/src/content/notice/notices.ts`のファイルの画面で編集し、新しいブランチでPRを作る
   - 値: 自分の記述だけを変える。他のお知らせの記述は変えない。

     | 操作 | 変更 |
     | --- | --- |
     | 出す | 配列に1件足す。`publishedAt`は今の日本時間(秒まで。例 `2026-01-01T09:00:00+09:00`)、`importance`と`persistence`は種類に従い、`body`は本文にする |
     | 消す | `publishedAt`が同じ記述だけを消す。配列全体を空にするのは、出ているお知らせが他に無いと確かめた時だけにする |

     本文を直す時は、同じ`publishedAt`のままなら、閉じた端末では再び出ない。閉じた端末にも出す時は、記述を直して`publishedAt`を今にする。

   - 内容: 出した時は、`publishedAt`を、その時点の工程の障害対応記録の行に残す。PRの Files changed が`apps/web/src/content/notice/notices.ts`の1ファイルだけで、自分の記述の変更だけであることを確かめる。必須のチェックが通ったらマージする。他のPRと衝突する時は、GitHubの画面で、他のPRの記述を残して解消する。
   - 合格: マージされる。

2. **画面: 告知が配信されたことを確かめる**
   - 場所: Vercel > `aims-archery.com`のプロジェクト > サイドバーの「Deployments」で配信を見た後、新しいタブ(Service Workerの無いプライベートウィンドウ)で`https://aims-archery.com`を開く
   - 合格: マージの後の配信がReadyで、1の変更がアプリに表示され、他のお知らせが残っている。開いたままのアプリと、更新が遅れる端末には、画面を移る、または開き直すまで届かない。
   - うまくいかない時: 配信がReadyでなければ待つ。Readyでも出なければ、1の値を見直す。

## 復元に失敗した場合

新しいプロジェクトへの復元(`recovery restore new`)と一時DBへの復元(`recovery restore local`)の失敗は、次のとおり扱う。

| 状況 | 対応 |
| --- | --- |
| 書き換えの前に止まった(入力の不備は理由を表示する。接続の失敗、版の不一致、空でない、ロックできないなどは、理由と「書き換えを始める前に止まりました」を表示する) | 復元先のデータは変わっていない。消去も破棄もせず理由を確かめる。他の接続でロックできない時は、時間を置いて同じ操作をやり直す。版が合わず直せなければ、別の空の復元先を使う |
| 書き換えを始めた後に失敗した、または確定の成否が分からない | 復元の終わった環境として使わず、公開もしない。対象を確かめて破棄し、空の復元先を用意し直してやり直す。新しいプロジェクトは[06_switch.md](06_switch.md)の「新しいプロジェクトを作り直す時」を行う。一時DBは`recovery restore local`をやり直す(前の一時DBを消して作り直す) |

- 破棄は、利用者と削除したアカウントを含め、復元で入れたデータを残さないことで、方法は問わない。運営者が対象を確かめて行い、復元の部品は削除も初期化もしない。
- `db reset`や全消去のSQLでDBを空にしてやり直さない。データのある復元先へのやり直しは、空の確認で止まる。
