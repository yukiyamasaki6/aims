# 止めた本番を直して再開する

止めた本番(旧本番を使い続ける経路)を直し、確かめて再開する。
[01_triage.md](01_triage.md)の経路の表から、1、2、3のいずれかへ直接入る。
止めていなければ、先に[03_stop.md](03_stop.md)の1から行う。
読み方は[01_triage.md](01_triage.md)の「読み方」に従う。

1. **破損範囲を直す**
   - 内容: [04_repair.md](04_repair.md)の1から行う。終わると、04_repair.mdの5の出力がこの手順の2を示す。

2. **原因の修正を反映し、止まったままかを確かめる**
   1. **【戻せない】画面: 原因の修正のPRをmainへ入れる**
      - 条件: 原因の修正(アプリかDBの定義)がある場合。無ければ2-2へ。
      - 注意: `supabase/`のmigrationか設定を変えるPRでは、マージでCDが動き、本番のバックアップがR2に1件増える(30日は消せない)。
      - 内容: 修正のPRを通常どおりマージする(アプリはVercelの本番の配信、DBの定義はCDのmigrationで反映される)。
   2. **端末: CDの記録と停止を確かめる**
      - コマンド: `recovery cd stopped`
      - 内容: 止まり始めの後にCDが動いていれば、終わりを待って記録を判定する(接続先が本番、本番の設定の上書き、成功、APIの設定を書けず Data API が無効のまま)。CDの対象に触れる変更が無くCDが動いていなければ、CDを起動しない。どちらも最後に止まったままかを確かめる。CDが動いた場合の所要時間は約2〜3分。
      - 合格: `OK`
      - うまくいかない時: 「直ちに画面でオフにして Save を押してください」と出たら、[03_stop.md](03_stop.md)の「止め直す時」を行い、この2-2をやり直す。出力が`recovery cd stopped --dispatch`を示した時だけ、それを実行する。

3. **再開の前に確かめる**
   1. **端末: 再開の前の確認を行う**
      - 条件: R2の値を入れていなければ、先に[02_prepare.md](02_prepare.md)の4でトークンを作る(値はこの操作が尋ねる)。
      - 値:

        | 値 | 得る場所 |
        | --- | --- |
        | WorkerのURL(尋ねられた時だけ) | 画面: Cloudflare > Workers & Pages > Overview で`aims-account-deletion-log`を選ぶ > Settings > Domains & Routes の`workers.dev`のURL。`https://`が無ければ先頭に付け、末尾にパスを付けない |

      - コマンド: `recovery deletions && recovery pre-resume prod`
      - 内容: アカウント削除ログの一覧を取っていなければ取る。止まったままか、アカウント削除ログを取り直して前の一覧と同じか(利用者のIDは出さない)、削除ログの利用者がいないこと、権限(記録と利用者を自動で選ぶ)、削除ログの送り先を確かめる。公開キーを削除している間は、出力がData APIを画面で確かめるよう示す。その時は、[03_stop.md](03_stop.md)の1の画面でData APIが無効と表示されていることを確かめる(有効なら、[03_stop.md](03_stop.md)の「止め直す時」へ)。
      - 合格: `OK`
      - うまくいかない時: 止まっていなければ、[03_stop.md](03_stop.md)の「止め直す時」を行い、この3-1をやり直す。削除ログの一覧に差があれば、書き戻した場合は[04_repair.md](04_repair.md)の2から(最新の一覧で一時DBへ復元し直し、範囲を確かめ直して書き戻す)やり直し、書き戻していなければこの3-1をやり直す。ほかの不合格は再開せず止めたままにし、[01_triage.md](01_triage.md)の切り分けの3で原因を調べる。

   2. **画面: 認証の設定を確かめる**
      - 注意: 値は変えない。
      - 場所: Supabase > 本番 > Authentication の各ページ
      - 合格: 次の全て。設定の値は`supabase/config.toml`で読む(GitHubのリポジトリの画面でも読める)。

        | ページ | 合格 |
        | --- | --- |
        | Users | 利用者の一覧が表示される |
        | URL Configuration | Site URLとRedirect URLsが、`[remotes.production.auth]`の`site_url`と`additional_redirect_urls`と同じ |
        | Sign In / Providers > Google | 有効で、Client IDがGitHub > リポジトリ > Settings > Secrets and variables > Actions > Variables の`GOOGLE_OAUTH_PROD_CLIENT_ID`と同じ |
        | Emails > SMTP Settings | 有効で、`[remotes.production.auth.email.smtp]`の`host`、`port`、`user`、`admin_email`、`sender_name`と同じ |
        | Attack Protection | CAPTCHAが有効で、`[auth.captcha]`の`provider`(Turnstile) |
        | Auth Hooks | Custom Access Token が有効で、`[auth.hook.custom_access_token]`の`uri`の関数(`public.email_otp_access_token_hook`) |

      - うまくいかない時: 再開せず、設定の誤りを[01_triage.md](01_triage.md)の切り分けの2の「認証」で調べる。CDが当てる設定なら、修正をmainへ入れて2から。

   3. **端末: 同期の世代を替える**
      - コマンド: `recovery resync prod`
      - 内容: 端末に、持っている記録の写しを取り直させる([仕組み](../mechanism.md#クライアントの再同期))。書き戻しで`revision`が戻った対象も取り込み直させる。
      - 合格: `OK`
      - うまくいかない時: 済みと表示され、その後に書き戻しをやり直していれば、`recovery resync prod --again`。

4. **再開する**
   1. **画面: Data APIをオンにして Save を押す**
      - 場所: Supabase > 本番 > Integrations > Data API > Overview の「Enable Data API」
      - 合格: 保存の通知が出る。

   2. **端末: 再開を確かめる**
      - コマンド: `recovery resumed`
      - 内容: 表とRPCが権限で拒否され(`42501`)、認証の入口が応答し、公開するスキーマが`public`だけであることを確かめる。合格しなければ、反映を待って60秒後に1回だけやり直す。
      - 合格: `OK`なら4-5へ。出力が「公開キーが拒否されています」なら4-3へ。
      - うまくいかない時: それ以外の`NG`は、下の「止め直す時」へ。

   3. **画面: 公開キー`default`を作り、Vercelの変数を替えて再配信する**
      - 条件: 4-2の出力が「公開キーが拒否されています」の場合。
      - 場所と内容:

        | 順 | 場所 | すること |
        | --- | --- | --- |
        | 1 | Supabase > 本番 > Project Settings > API Keys の Publishable key > New publishable key | 名前を`default`にして作る |
        | 2 | Vercel > `aims-archery.com`のプロジェクト > サイドバーの「Environment Variables」 | Productionの`NEXT_PUBLIC_SUPABASE_ANON_KEY`の行が、Productionだけの行であることを確かめ、行の右の「…」から1で作ったキーにして保存する |
        | 3 | Vercel > `aims-archery.com`のプロジェクト > サイドバーの「Deployments」> 今のProductionの配信の行の「…」> Redeploy | 確認の窓で「Use existing Build Cache」を外して Redeploy |

      - 合格: 配信がReadyになる。

   4. **端末: 作ったキーを入れて再開を確かめる**
      - 値: 公開キー(4-3の1で作った`default`。`sb_publishable_`で始まる)
      - コマンド: `recovery input prod-key && recovery resumed`
      - 合格: `OK`
      - うまくいかない時: 下の「止め直す時」へ。

   5. **【戻せない】画面: 確認用アカウントで登録し、記録を作って読む**
      - 注意: 確認の後に[07_aftercare.md](07_aftercare.md)の1で削除し、削除しても削除ログがR2に最大31日残る。開いたままの画面はすぐには新しいキーを使わない([仕組み](../mechanism.md#公開キーの交換と端末))ため、プライベートウィンドウを全て閉じてから行う。
      - 内容: 開いているプライベートウィンドウを全て閉じてから1つ開き、`https://aims-archery.com`で、AIMSに登録していない、運営者が受信できるメールアドレスで登録する。記録を1件作って読む。閉じる。
      - 合格: 登録、記録の作成、読み取りができる。
      - うまくいかない時: 下の「止め直す時」へ。

   6. **画面: 再開を告知する**
      - 値: 再開したことと、失われた範囲があればその範囲。4-3で公開キーを作り直した場合だけ、最後に次の文を含める(作り直していなければ含めない): 「アプリのタブとホーム画面のアプリを全て閉じてから開き直し、サインインし直してください。端末のデータは消さないでください。」
      - 内容: 再開の告知(重要・一時。[利用者への告知](../mechanism.md#利用者への告知))を、[01_triage.md](01_triage.md)の「告知を出す時」で出す。停止の告知を出していた場合は、同じPRで停止の記述を消す。次は[07_aftercare.md](07_aftercare.md)。

## 止め直す時

4-2、4-4、4-5が合格しない時は、再開を終えたとせず、次を順に行う。

1. **画面: Data APIをオフにして Save を押す**
   - 場所: Supabase > 本番 > Integrations > Data API > Overview の「Enable Data API」
2. **【戻せない】画面: 4-3で作った公開キーを削除する**
   - 条件: 4-3を行った場合。
   - 注意: 再開には、キーの作成と再配信がもう一度要る。Secret keyと旧形式のキーは操作しない。
   - 場所: Supabase > 本番 > Project Settings > API Keys
   - 内容: Publishable key の`default`の行のメニュー > Delete API key で、キー名を入力して確定する。
3. **端末: 止まったことを確かめる**
   - コマンド: `recovery stopped`
   - うまくいかない時: 公開キーが拒否されて判定できない時は、1の画面でData APIが無効と表示されていることを確かめて`yes`を入れる。
4. **原因を調べ、3から**
   - 内容: [01_triage.md](01_triage.md)の切り分けの2で原因を調べて直し、この手順の3からやり直す。
