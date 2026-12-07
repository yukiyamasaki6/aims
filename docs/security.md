# セキュリティ

## 認証

- **方式**: Supabase Authの標準メールOTP、またはGoogle(OAuth、PKCE)で新規認証する。登録とログインの入口を分け、コードの送付・閲覧・リンク操作だけでは認証しない。
- **紐付け**: auth.users.idとpublic.users.idを1:1で維持する。
- **パスワードの禁止**: Custom Access Token Hookで今回の方式がpasswordならトークン発行を拒否する。許可はotp・token_refresh・email_change・oauth(Googleでのサインインと結合の戻りの交換)だけで、欠落とその他(id_tokenを含む)も拒否する。
- **保存データ**: OTP新規登録でAuthが内部のランダム値を保存しても、パスワード認証への利用を禁止する。
- **セッション更新**: 今回の方式がtoken_refreshなら更新を許す。
- **Hook権限**: claimsをそのまま返すSECURITY INVOKER関数を使い、実行はsupabase_auth_adminだけに許可する。PUBLIC・anon・authenticatedから実行できない。

## レート制限・CAPTCHA

| 設定 | 制限対象 | 単位 | 制限値 |
| --- | --- | --- | --- |
| rate_limit.sign_in_sign_ups | 同一IPからのサインイン・登録要求 | 5分間 | 30回 |
| rate_limit.token_verifications | 同一IPからのOTP確認 | 5分間 | 30回 |
| rate_limit.token_refresh | 同一IPからのセッション更新 | 5分間 | 150回 |
| rate_limit.email_sent | プロジェクト全体のメール送信 | 1時間 | 100通 |
| CAPTCHA（Turnstile） | signInWithOtpによる送信・再送、メール変更のコード再送。削除の再確認も同じAPIを使う。GoogleのOAuth(サインイン・追加)は対象外 | 要求ごと | 検証必須 |

verifyOtpによるコード確認と削除RPCはCAPTCHAを要さない。コード確認は標準Authの検証制限を通す。
UIの60秒の再送待機に加えて、プレビュー・本番のAuth送信間隔も60秒に設定する。IP制限はホスト側の正しいヘッダ設定を前提とする。
独自のOTP照合、試行回数カウンター、署名鍵、削除チャレンジは置かない。

## Google

- **自動結合**: 確認済みの同じメールアドレスの利用者へ、認証サービスがGoogleの手段を自動で結び付ける(止められない)。
- **手動の結合**: 有効にする(認証サービスのbeta)。追加は`linkIdentity`で、認証サービスは`/callback`の時点で、追加を始めたセッションの利用者に結び付ける。別の利用者に結び付いたGoogleは`identity_already_exists`で拒否される。追加の前の再認証は求めない。
- **知らせるメール**: 認証サービスの標準の通知メール(結合`identity_linked`、解除`identity_unlinked`)を有効にする。送るのは認証サービスで、アカウントのメールアドレスへ届く。AIMSは送らない。
- **解除**: 画面はGoogleの解除だけを提供する。DB関数`ensure_email_identity()`(SECURITY DEFINER、authenticatedだけ、本人だけ、確認済みのアドレスだけ)で、認証サービスのメール変更の完了時と同じ形のメールの手段を作ってから、標準の`unlinkIdentity`を呼ぶ。関数は本人の確認済みの`auth.users.email`を手段として形にするだけで、OTPでサインインできる範囲を変えない。
- **メールの手段の解除の禁止**: `auth.users`の行が残ったまま`auth.identities`からメールの手段(`provider = 'email'`)だけを削除することを、DBのトリガーで拒否する。
  直接の`unlinkIdentity`で、攻撃者のGoogleを結び付けた後にメールの手段を外し、メール変更の二重確認なしにアカウントを乗っ取る連鎖を防ぐため。
  アカウント削除に伴う手段の行の削除、Googleの解除、メール変更の完了による書き換えは通す。
  確認していないアカウント(コードを要求しただけ)の未確認の手段は、同じアドレスのGoogleの自動結合で認証サービスが消すため通す。記録を持たず、連鎖の対象にならない。
  画面にはメールの手段を外す操作が無く、画面の動作と利用者への影響は変わらない。
- **設定値**: GoogleのクライアントIDはGitHubのVariables、シークレットはGitHubのSecretsから、`supabase config push`で環境ごとに入れ、リポジトリに置かない。戻り先は`additional_redirect_urls`の許可リストに限る。

## メール変更・削除の認可

メール変更はdouble_confirm_changesを有効にし、現在と新しいメールの両方のコードを要求する。現在のパスワードは要求しない。
メール変更後も他の端末のセッションを一斉終了せず、確認結果のOTPセッションをSDKが採用する。
削除RPCは、要求対象IDとauth.uidが一致し、利用者が実在することを確認し、DB時刻でJWTのamrにmethod=otpの直近60秒以内の証跡があることを検査する。
60秒ちょうどを許容し、パスワードだけ・欠落・不正・古い証跡・未来の時刻を拒否する。iat・更新時刻・利用者全体の最終ログイン時刻で代用しない。
画面は直近のOTPログインがあっても削除のたびに新しいコード確認を求める。DBは通常ログインのOTP認証も区別せず、画面を介さない呼出しにも同じ条件を適用する。OTP不足の場合は削除・匿名化を行わない。
OTPの再確認は同じ利用者の新セッションを作り、古いJWTや別セッションの認証時刻を更新しない。
削除はSECURITY DEFINER関数で行い、サービスロールと管理APIを使わない。Authがコードの正誤を検証し、DBは認証証跡と対象を認可する。

## 受け入れる残余リスク

- 画面は削除のたびにコード確認を求めるが、DBはそれを区別しない。直近60秒の有効なOTP由来JWTを持つ者は、画面を介さず直接RPCを呼べば、通常ログイン直後も追加確認なしで削除できる。削除用途の証明と単回許可は保証しない。
- サインアウト等で認証サービス上のセッションを終了しても、期限内のJWTはDBの署名・期限・amr条件を満たす間は利用できる。RPCはAuthのセッション現存を毎回問い合わせない。
- 同じ放置端末でメールも利用可能なら、新しいコードを取得される可能性がある。OTPはフィッシングへの耐性や要求端末への束縛を保証しない。
- 直接APIからパスワードの設定・変更自体が成功することはある。保存値や他セッションへの影響は残るが、Hookによりパスワードによる新規認証は復活しない。
- サインイン済み利用者はメール変更の直接API応答から登録有無を調べられる。画面の登録・ログインは既知の応答を共通表示にする(Googleの手段にだけ残るアドレスの例外を除く。下の「古い・異なるGoogleのアドレス」)。
- 削除後の旧JWTは期限まで認証サービス以外へ届く。対象の記録は所有者・所属・チームを通した読み取りのRLSで見えず、書込みは所有者の検査・外部キーで拒否するが、的や共有プリセットは従来の共有権限で読め、全ての利用者の`id`と名前も読める。同じメールの再登録先には結び付かない。
- 削除の前に取得したバックアップには、削除したアカウント(メールアドレス、認証手段)と記録が、取得から最大30日残る。保管先は運営者だけが読め、期限を過ぎると消える。復元するときは、取得の後に削除されたアカウントを削除の後と同じ状態に戻す(`recovery/spec.md`)。
  書き換えを始めた後に失敗したか、確定の成否が分からない復元先は、完了した環境として使わず公開もせず、削除したアカウントを残さないよう、対象を確かめて破棄する(`recovery/procedures/01_triage.md`の「復元に失敗した場合」)。
- そのため、削除の記録(`deletions/<利用者ID>`)が、バックアップの外の保管先に残る。中身と保持期間は`docs/features/auth/delete-account/requirements.md`の「削除される記録」に従う。運営者だけが読め、期間内はロックで消すことも上書きすることもできない。
- 削除の記録のWorkerに届かない間(Cloudflareの障害、Vaultの設定の欠落を含む)は、アカウントの削除が失敗する。削除の記録を残せないまま削除しないため(`recovery/mechanism.md`)。
- 削除の記録を書いた後にDBのコミットが失敗すると、削除されていない利用者の記録が残る。復元すると、その利用者は削除の後と同じ状態になる。起きる見込みは低い。
- Googleの自動結合: そのGoogleアカウントを使える者は、同じメールアドレスの既存のアカウントに入れる。メールアドレスを使える者がOTPで入れることと同じ程度の危険として受け入れる。
- Googleで作ったアカウントにも、Googleのアドレスへのメールのコードでサインインできる。
- 追加の前の本人確認が無い: 盗まれたセッションで攻撃者のGoogleを結び付けられ、以後そのGoogleでサインインされうる。認証サービスの標準の通知メール(結合)で気付き、設定から解除できる。
- 古い・異なるGoogleのアドレス(登録有無を知らせない方針の例外):
  - 対象は、どの利用者のメールアドレスでもなく、Googleの手段にだけ残るアドレス(メール変更前のGoogleのアドレス、アカウントと異なるアドレスで追加したGoogleのアドレス)である。
  - このアドレスでOTPを要求すると、認証サービスは422 `user_already_exists`を返し、メールを送らず、フックも呼ばない。
  - 直接の呼出しで、そのアドレスがGoogleの手段として使われていることが分かる。画面で隠しても守れず、正当な利用者の不利益になるだけのため、画面も「このメールアドレスはGoogleアカウントで登録されています。」と示し、コード入力へ進めない(auth/signin)。
  - 例外はこの場合に限る。通常の登録済み・未登録のアドレスは、従来どおり共通の表示にする。
  - 案内のために、新しい送信の仕組みは作らない。

## 認可マトリクス

| 対象テーブル   | SELECT                          | INSERT                        | UPDATE                        | DELETE                        |
| :------------ | :----------------------------- | :---------------------------- | :---------------------------- | :---------------------------- |
| `users`       | RLS: 認証済みユーザー全員(列は`id`・`name`だけ) | RLS: 不可 | RLS: `auth.uid() = id`(`name`は空にできず、決めた後はNULLに戻せない) | RLS: 不可 |
| `rounds`      | RLS: 読めるラウンド(`can_read_round`) | RLS: 直接操作不可<br>RPC: 認証済みユーザー（作成時に、射手の番号1を持つ所有者として登録） | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 直接操作不可<br>RPC: 所有者で、そのラウンドの所有者が1人の場合 |
| `round_owners` | RLS: 読めるラウンド(`can_read_round`) | RLS: 直接操作不可<br>RPC: `create_round`（作成者）、`add_round_owner`（所有者が、同じチームのメンバーを加える） | RLS: 直接操作不可<br>RPC: `set_round_owner_number`（所有者。対象も所有者） | RLS: 直接操作不可<br>RPC: `leave_round`（自分だけ。ほかに所有者がいる場合）、`cancel_round_owner_addition`（追加した所有者が、追加から15分以内）、`delete_account`（本人） |
| `distances`   | RLS: 見える`rounds`がある | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) |
| `shots`       | RLS: 読めるラウンド(`owned_round_ids()`にあるか、`private.team_rounds`にある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) |
| `round_events` | RLS: 読めるラウンド(`can_read_round`) | RLS: 直接操作不可<br>RPC: 作成時は認証済み、以後は所有者（削除は唯一の所有者） | RLS: 不可（追記専用） | RLS: 不可（追記専用） |
| `distance_events` | RLS: 読めるラウンド(`can_read_round`) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 不可（追記専用） | RLS: 不可（追記専用） |
| `shot_events` | RLS: 読めるラウンド(`owned_round_ids()`にあるか、`private.team_rounds`にある) | RLS: 直接操作不可<br>RPC: そのラウンドの所有者(`round_owners`に自分の行がある) | RLS: 不可（追記専用） | RLS: 不可（追記専用） |
| `round_owner_events` | RLS: 読めるラウンド(`can_read_round`) | RLS: 直接操作不可<br>RPC: `create_round`（認証済み）、`add_round_owner`・`cancel_round_owner_addition`・`set_round_owner_number`・`leave_round`（所有者）、`delete_account`（本人） | RLS: 不可（追記専用。匿名化は`delete_account`だけ） | RLS: 不可（追記専用） |
| `teams` | RLS: そのチームのメンバー(`is_team_member`) | RLS: 直接操作不可<br>RPC: `create_team`（名前を決めた利用者） | RLS: 直接操作不可<br>RPC: `rename_team`（チームの管理者） | RLS: 直接操作不可<br>RPC: `delete_team`（チームの管理者） |
| `team_members` | RLS: そのチームのメンバー(`is_team_member`) | RLS: 直接操作不可<br>RPC: `create_team`、`join_team`（招待コードを入力した、名前を決めた利用者） | RLS: 直接操作不可<br>RPC: `set_team_member_role`（チームの管理者） | RLS: 直接操作不可<br>RPC: `remove_team_member`（本人の脱退、またはチームの管理者） |
| `team_invites` | RLS: そのチームの管理者(`is_team_admin`) | RLS: 直接操作不可<br>RPC: `issue_team_invite_code`（チームの管理者。招待コードが無いときだけ） | RLS: 直接操作不可 | RLS: 直接操作不可<br>RPC: `delete_team_invite_code`（チームの管理者） |
| `target_faces`, `target_face_spots`, `target_face_rings` | RLS: 認証済みユーザー全員 | RLS: 直接操作不可 | RLS: 直接操作不可 | RLS: 直接操作不可 |
| `preset_rounds` | RLS: 公式(`owner_id`がnull)と自分の個人プリセット(`owner_id = auth.uid()`) | RLS: `auth.uid() = owner_id` | RLS: 不可 | RLS: `auth.uid() = owner_id` |
| `preset_distances` | RLS: 読める`preset_rounds`がある | RLS: 親の`owner_id`が`auth.uid()`と一致する | RLS: 不可 | RLS: 不可（親の削除の`CASCADE`で消える） |
| `sync_generation` | RLS: 認証済みユーザー全員(列は`generation`だけ) | RLS: 直接操作不可 | RLS: 直接操作不可 | RLS: 直接操作不可 |

`preset_distances`のSELECTは読める`preset_rounds`があることで、INSERTは親の`preset_rounds.owner_id`判定に従う（親を辿ってRLSを評価する。`distances`が`rounds`を辿るのと同じパターン）。他の利用者の個人プリセットは、同じチームでも読めない。
読めるラウンドは、自分が所有者であるラウンドと、所有者の誰かと自分が同じチームのメンバーであるラウンドである(`rounds/sharing`)。番号を持たない所有者も同じである。
`distances`のSELECTは見える`rounds`があることで判定する。`rounds`・`round_owners`・`round_events`・`distance_events`・`round_owner_events`は`can_read_round`を直接呼ぶ。
`shots`・`shot_events`のSELECTは、行の`round_id`が`owned_round_ids()`(自分が所有者のラウンド)の結果にあるか、`private.team_rounds`(自分と同じチームのメンバーが所有者のラウンド)にあることで判定する。2つを合わせた範囲は`readable_round_ids()`と同じである。
`private.team_rounds`は持ち主`postgres`の権限で読むビュー(`security_barrier`)で、`private`スキーマはAPIに公開しない。USAGEとSELECTは`authenticated`だけが持つ。
`can_read_round`・`readable_round_ids`・`owned_round_ids`・`is_team_member`・`is_team_admin`は`SECURITY DEFINER`の関数で、EXECUTEは`authenticated`だけが持つ（`PUBLIC`・`anon`は持たない）。ラウンドとチームの書き込みのRPCも同じである。
ラウンドの所有者・チームの管理者の人数と、名前を検査するトリガー関数は、`PUBLIC`・`anon`・`authenticated`の実行権限を持たない。
チームの書き込みのRPCの判定は`teams/membership`、ラウンドの所有者のRPCは`rounds/roles`、射手の番号は`rounds/shooters`に従う。
所有者のダイアログが出す、ラウンド共有の一覧(自分のチームのメンバー)や射手の番号の選択肢、メニューの出し分けは、表示の都合である。権限と不変条件の検査はRPCが行い、その結果が正である。同じチームでない利用者の追加と、所有者でない利用者の呼び出しは`PT403`で拒否する。
射手の番号は認可に使わない。矢を書けるのはラウンドの所有者だけで、番号を指定できる影響はそのラウンド内に限る。読める範囲は所有者の行だけで決まり、番号では変わらない。
`set_round_owner_number`は、呼び出し元と対象の両方が所有者であることを確かめる。所有者どうしは対等で、ほかの所有者の番号も変えられる。
読み出しのRPC`cancellable_round_owner_ids`は、呼び出し元が所有者でなければ空を返す。
所有者の履歴(`round_owner_events`)を追記するのは`SECURITY DEFINER`の関数と`purge_account`だけで、操作者は`auth.uid()`で決め、引数で受けない。

「直接操作不可」はRLSポリシーとテーブルのGRANTの両方がなく、`permission denied`（42501）で拒否される。
書き込み経路が必要になった時点で、ポリシーとGRANTを設計して追加する。
`target_faces`系はシードのみで、アプリから書き込まない。
`sync_generation`の行は、運営者が書く(`recovery/mechanism.md`の「クライアントの再同期」)。
`users`の行は`handle_new_user`トリガーが作り、`auth.users`の削除の`CASCADE`で消える。
`delete_account(expected_user_id)`はSECURITY DEFINERで、EXECUTEは`authenticated`だけが持つ(`PUBLIC`・`anon`は持たない)。`users`の削除と、他の表の削除・匿名化は、この関数だけが行う。チームの管理者が自分1人のチームがある利用者の削除は拒否する。匿名化の置き先は「削除済みの利用者」(`00000000-0000-4000-8000-000000000001`)で、`auth.users`の行を持ち、サインインできない。

ラウンド・距離・矢の変更は専用のイベントRPCだけを経由する。RPCはクライアントから受け取った識別子を権限判定の根拠としてそのまま信用せず、対象の親関係から実際のラウンドを特定し、`auth.uid()`がそのラウンドの所有者であること（ラウンドの削除は唯一の所有者であること）を確認する。矢の記録は射手の番号(1〜4の整数)の指定を必須とする。番号は事前の登録が要らず、認可に使わない。射手の指定は実行者の記録（`author_id`）や権限を変えない。`author_id`もRPC内で`auth.uid()`から設定する。権限確認、イベント追記、`revision`採番、射影更新は同一トランザクションで行い、確定した`revision`を返す。

書き込みRPCの拒否は2種類で、認可の拒否は`PT403`、契約の不一致(引数の形や範囲の不正)は`PT422`である。`PTxyz`はPostgRESTがHTTPステータスxyzで返す独自のSQLSTATEで、Postgres自身のコード(権限不足の`42501`など)と区別できる。
業務規則(後勝ち、削除、不変条件、構成と矢の整合)で効かない操作・項目は、拒否せず受理して応答で返す。イベントには効いた項目だけを記録し、効かなかった操作・項目と拒否した操作はどこにも記録しない。
存在しない距離への操作は、認可より前に`MISSING`で効かないと返す。距離IDは端末が作る推測できないUUIDで、他のラウンドの情報は漏れない。存在する距離への権限の無い呼び出しは`PT403`で拒否する。
履歴の取得の関数`rounds_list`・`distances_list`と、それらが対象のラウンドとして読む`history_rounds`は、所有者`postgres`の権限で動く(`SECURITY DEFINER`、`search_path`を固定)読み取り専用の関数で、表のRLSを通らず、読める範囲(`can_read_round`と同じ条件)を関数の中でラウンドごとに判定する(ユーザーが承認したRLS以外の形)。実行権限は`authenticated`だけが持つ。引数(`p_owner_ids`、続きの起点`p_after_id`)は信用せず、返るのは呼び出し元が読めるラウンドのうち完了したものだけで、読めないラウンドは続きの起点にもならない。
点数一覧のCSV出力の関数`rounds_export`・`distances_export`も、同じく所有者の権限で動き、読める範囲を関数の中で判定する読み取り専用の関数である。実行権限は`authenticated`だけが持つ。引数に指定できるID(`p_ids`)は信用せず、返るのは呼び出し元が読める完了した有効なラウンドの内容だけである。
一括の取得の関数`owned_rounds(p_ids)`は、呼び出し元の権限で動く(`SECURITY INVOKER`、問い合わせへ展開させるため`search_path`は固定せず、名前をスキーマで修飾する)読み取り専用の関数で、呼び出し元が所有者のラウンド(`owned_round_ids()`)だけを返し、`rounds`以下はRLSを通る。実行権限は`authenticated`だけが持つ。
`shot_fits`(矢がラウンド構成で有効かの判定)は、`PUBLIC`・`anon`・`authenticated`の実行権限を持たない内部関数である。
