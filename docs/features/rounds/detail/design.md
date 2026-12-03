# rounds/detail 設計

## 概要

`/rounds/[id]`でラウンドのスコアカードを表示する。
エンドごとの記録と小計、距離ごとの合計、ラウンド全体の合計と最高点数・X数を、1画面で確認する。
集計はクライアントの純粋関数で行い、的のリング構成から、Xの有無と最高点数・次の点数を導く。
画面の枠は静的で、ラウンドはクライアントが取得するため、オフラインでも枠は開き、取得の失敗を枠内で区別して表示する。
画面の状態は、ベース(取得した状態、通信できないときは端末に保持した状態)に操作の列を重ねた1つで、2つの規則で扱う。
的の一覧は、端末に保存済みのものを使って開く。保存が全く無いときだけ、窓口が的を個別に取得し(`fetchTargetFaces`)、保存されるまで内容を出さず、取得の結果(取得中・オフライン・エラー)をそのまま表示する。
表示の規則は、状態が入力中のラウンドだけを「入力中」と見せる(`isRoundInProgress`。空のマスの有無や記録日では決めない)。
保持の規則は、読むだけでない入力中のラウンドか、ベースに反映されていない操作(未送信、または確定済みで取得に未反映)が残るラウンドを、オフラインで開けるよう端末に持つ(`keepsRoundBase`)。完了で送信済みのラウンドと削除が受理されたラウンドは、ベースも操作も端末に残さない(見つからないと分かったラウンドは保存を消し、メモリの記録だけが削除済みを持つ。未送信の操作は保存に残り、破棄で組ごと消える)。
点数の入力は`rounds/score-entry`、設定の編集は`rounds/setup`、同期は`rounds/sync`が扱う。

## 画面と状態

| 領域 | 内容 | 固定表示 |
| :--- | :--- | :--- |
| ヘッダー | 「戻る」リンク、ラウンド名(押すとその場で編集できる。空のときはプレースホルダー。`rounds/setup`)、プリセット保存、ラウンドのメニュー(幅768px未満と、幅768px以上でレフトパネルが閉じている間は、左端にメニューボタン。`app/navigation`) | 共用のヘッダー枠(スクロール領域の外の上端) |
| ラウンドの結果 | 合計。条件を満たすときだけ最高点数・X数、または最高点数・次点数を併記 | 領域の上端 |
| 距離の結果 | 距離ごとの合計と、最高点数・X数、または最高点数・次点数 | 距離の範囲内で、領域の上端のラウンドの結果の下 |
| エンド | 射数/エンドの個数のマスと、マスごとの矢の点数(マスの番号順。`rounds/score-entry`)、エンドの小計 | なし |

枠の状態は、取得の結果で決まる。

| 状態 | 表示 | 判定 |
| :--- | :--- | :--- |
| 取得中 | ヘッダー(「戻る」だけ。ラウンド名は出さない)と読み込み中の表示 | 取得が完了していない(読み込みの開始から10秒まで) |
| 見つからない | 「ラウンドが見つかりません。」とヘッダーの「戻る」リンク。存在しない・権限なし・論理削除済み・端末の列に削除がある・他の端末で削除された・作成が破棄された・UUIDでないIDを区別しない。URLは詳細のまま | ラウンドが得られない |
| 端末のベースで表示 | ラウンドの内容(オンラインと同じ) | 端末が保持するラウンドで、的の一覧の保存分がある(取得の完了を待たずに開き、取得は同期が続ける。取得に失敗しても次の契機まで保存済みの表示が続く) |
| オフライン | ヘッダー(「戻る」だけ。ラウンド名は出さない)と、「ネットワークに接続されていません」と再試行 | `navigator.onLine`が`false`で、端末がオフラインで開けるベースか、的の一覧の保存分を持たないラウンド。ベースを持たないときの表示は`app/offline-pwa` |
| 取得エラー | エラーメッセージと再試行 | 取得がエラー。通信失敗は「読み込みに失敗しました。」(端末がオフラインで開けるベースを持たないラウンド)。的の保存分が全く無く、保存が現れないまま取得の打ち切りに達したときも同じ |
| 取得中(的) | 読み込み中の表示。取得が完了すると内容を表示する | 的の保存分が全く無く、保存が現れていない(同期が常駐の取得で保存する。`rounds/setup`) |

- 点数の記録で、合計・小計・最高点数・X数は、追記の直後に更新する(保存の完了を待たない)。
- 入力中で距離がないラウンドでは、ラウンド編集ダイアログを開いた状態で表示する。
- 入力中のラウンドでは、最初の空のマス(距離の並び順、エンドの昇順、マスの番号順)を指して、テンキーを展開する。空のマスが無ければ何も指さない。
- 完了のラウンドは、マスを指さず、テンキーを展開せず、距離がなくてもラウンド編集ダイアログを開かない。
- Xのある的は「最高点数/X数」、ない的は「最高点数/次点数」を表示する。X数は`score_str`、その他は`score_int`から数える。
- ラウンド全体の最高点数・X数は、全距離でXの有無、最高点数、次の点数が一致するときだけ表示する。一致しなければ合計だけを表示する。

## 構成とデータの流れ

- `app/(main)/rounds/[id]/page.tsx`: 静的な枠の画面。`generateStaticParams`で`/rounds/_`だけをプリレンダーし（`dynamicParams = false`）、取得も`cookies()`も使わない。`/rounds/<ID>`はnext.configのrewriteで`/rounds/_`の枠へ向ける。何も生成せず、`RoundDetailClient`を描くだけである。
- `features/rounds/ui/round-detail-client.tsx`: `usePathname()`のIDを窓口(`features/rounds/ui/use-round-screen.ts`の`useRoundScreen`)から購読し、窓口の状態(読み込み中・準備完了・存在しない・オフライン・エラー)を描くだけにする。準備完了ならスコアカードに窓口の画面の値と追記を渡し、それ以外は枠の中に`FetchState`で出す(再試行は窓口の`retry`)。IDが読めないパス(枠のプレースホルダー、UUIDでないID)は別の部品で、購読せずに水和までは取得中の枠、その後は見つからない表示にする。IDごとに部品を作り直す(詳細から別の詳細へ履歴で移っても、Nextのルーターは同じ枠の部品を作り直さないため、前のIDの状態が残るのを防ぐ)。サーバー描画と水和は読み込み中の枠で一致させる。存在の判断(削除の操作、削除済みの記録、他の端末での削除、作成の消失)と取得の打ち切りは窓口が持つ。
- `features/rounds/domain/round-routes.ts`の`roundIdOfPath`: pathnameからUUIDを取り出す、経路の判定の関数。UUIDでなければ`null`で、問い合わせずに見つからないとする。
- `features/rounds/infrastructure/round-queries.ts`、`features/rounds/application/round-fetching.ts`: 問い合わせの組み立てはインフラ層(行は写さずそのまま返す)、取得の順序は手続きが持つ。行から端末のベースへの写しは、domainの`baseOfServerRound`(`round-tables.ts`)が1回で行う。ラウンド・距離・矢を1回のネスト取得で得る(ラウンドの取得は的を問い合わせない)。的は、窓口が個別の取得(`fetchTargetFaces`)で得る。一括の取得(`fetchRoundDetails`)は、的を1回の取得で得る。インフラ層が応答を`QueryOutcome`の種類へ写し(`db-response-outcome.ts`)、`content-fetcher.ts`が`fetchResultOf`(`domain/fetch-status.ts`。固定文を付けるのはこの関数だけ)を呼んで`FetchResult`にする。的は自分の分と公式に絞る。対象ごとの`revision`(取り消した矢・無効化した距離を含む)も返す。成功した的を端末に保存する(`features/rounds/infrastructure/reference-snapshot.ts`。個別の取得と一括の取得が保存する)。待ちは10秒である。
- `features/rounds/application/round-window.ts`(エントリは`round-window-entry.ts`): 詳細は`watch(roundId, listener)`でIDを購読する。購読者が0→1でエントリを作り、1→0で捨てる(同じIDの購読者は1つのエントリを共有する)。エントリは、記録の読み込みを待ち(10秒で超えたら切断ならoffline、そうでなければerror。その後に完了すれば続ける)、記録(ベース+操作)から存在と画面の状態を導く(判断は`features/rounds/domain/round-opening.ts`の`roundOpening`)。取得の規則は1つで、購読の最初の判定で削除の操作が無く(`deletedAtStart`が偽)、取得を始めておらず、サーバーに無い(ベースが無く、未確定の作成だけが起点)のでなければ、ラウンドの取得(`round-base-refreshing.ts`の`refreshRound`)を1回始める。メモリのベースが`null`(見つからないと分かった)でも、エントリを作るたびに取得し直す(仲間のラウンドは、加入などで後から読めるようになるため)。ベースが`null`の間の表示(`roundOpening`)は、購読の最初の判定でベースが既に`null`だったときだけ取得の結果で決め(結果待ちは読み込み中、`not-found`は見つからない、`offline`・`error`は取得の失敗の表示と再試行、成功してベースが入れば内容)、開いた後に`null`になった(端末の内容で表示中に削除を知った)ときは取得の結果によらず見つからないにする。作成が確定したとき、作成が確定せずに消えたとき、`retry`のときも同じ規則で取得する。端末にベースと的の保存分(空の一覧を含む)があれば、取得の結果を待たず、取得が失敗しても準備完了のままにする。作成が未確定のラウンドは、ラウンドも保存済みの的も取得せず、作成の操作を基準にする。削除の操作の判定は購読の最初の1回だけ(その後の削除の操作では画面を覆さない)。的の保存分が全く無いときは、窓口が的を個別に取得し、その結果(取得中・オフライン・エラー)を出す。offlineの間は通信が戻ったときに自動で再取得し、errorは`retry`でやり直す。結果の採用は最後に始めた実行の結果だけにする。効かなかった操作または項目がある応答を受けたときの取り直しは、同期が決める(`features/round-sync/application/round-sync.ts`)。
- `features/rounds/domain/round-base.ts`、`features/rounds/application/round-base-refreshing.ts`: 端末に持つベースの規則と、入力中のラウンドの一括の取得(`rounds/sync`)。`features/rounds/domain/round-view.ts`の`deriveRoundState`は、端末の組から画面と同じ導出で状態を求める関数で、一覧も使う(`rounds/history`)。一括の取得の反映は、一覧も同じ経路(`refreshAll`)を使う。一括の取得は、`disabled_at is null`かつ`status = in_progress`、または端末にベースか操作があるラウンドを得て、ラウンドごとにベースを差し替える。端末のラウンドのIDは50件ごとの取得に分けて並行に得る(入力中の条件は最初の取得に含め、以降の取得は入力中を除く)。すべての取得が成功したときだけ成功とする。返らなかったラウンドは、端末のベースの保存を消し、メモリの記録だけが削除済みを持つ(未送信の操作は残す)。
- `features/rounds/domain/round-tables.ts`、`features/rounds/domain/round-op-apply.ts`、`features/rounds/domain/round-view.ts`: サーバーのテーブルの形のベース(`RoundTables`)、操作の列を重ねる導出(RPCごとの処理)、画面の状態を導く`selectRoundState`、起点のテーブルに操作を重ねて画面の状態を求める`roundScreenState`(起点は`originOf`が記録から求める)。窓口の`append(roundId, operation)`は追記の直後の画面の状態を返す。完了のラウンドの編集で入力中へ戻す操作は、手続き`features/rounds/application/round-editing.ts`が積む(窓口が追記の前の状態を値で渡して呼ぶ。`rounds/completion`)。画面の状態は、端末の記録のベースと操作の列から求める(起点は記録のベース、無ければ作成の操作が表す状態)。`use-scorecard.ts`は窓口の画面の値(`RoundScreen`)と追記を受ける。
- `features/round-sync/application/round-sync.ts`: 端末のベースで開いたときの取り直し。取得に失敗しても、定期的な取り直しは行わず、次の契機(起動、通信の復帰、画面が見える状態、同じラウンドの開き直し、効かなかった結果の検出)まで端末のベースの表示が続く。ラウンドの取得(`roundDetail`、`roundDetails`)は`retry: true`で、数秒の瞬断は取得のライブラリの再試行が吸収する(的の個別取得も窓口が同じ取得のライブラリの再試行を使う)。結果の種類が「無い」なら、開き方によらず見つかりませんにする(作成が未確定のラウンドを除く)。
- `features/rounds/ui/round-detail-frame.tsx`、`back-link.tsx`、`use-round-origin.ts`: 詳細の枠と「戻る」リンク。ヘッダーの操作(戻る、ラウンド名、プリセット保存、ラウンドのメニュー)は、共用のヘッダーの行(左右の余白6px、高さ44pxの上下中央)に置く。ラウンドのメニューは枠を含めて32px四方のアイコン(図柄は24px、内側の余白は`p-1`で枠は変わらない)、戻るは`py-1 pl-0 pr-1.5 gap-0.5`(高さ32px。図柄は高さ24pxで、左右の空白を切り落とした幅16pxの枠に入れる。幅は〈の左の余白をなくした分、従来より8px狭い。`app/navigation`)、プリセット保存は28pxの背景のあるボタンの左右の外側に`mx-1`(4px)である(`app/navigation`)。`RoundDetailFrame`は、共用のヘッダー枠(`components/screen-frame.tsx`。`app/navigation`)を、`leading`に`BackLink`、`trailing`に受けた操作(`actions`。取得中・見つからない・オフライン・エラーでは無し)を入れて描き、子を本文領域に置く。スクロールの入れ物は持たず、子が決める。取得中・見つからない・オフライン・エラーの表示は、`round-detail-client.tsx`が`<main>`(`h-full overflow-y-auto`)をスクロールの入れ物にして描く。ヘッダーの下線と本文(ラウンドの情報、取得の状態の表示)の間に32pxの余白を取る(スコアカードの本文と取得の状態の表示の入れ物を`p-8`。ホーム・点数一覧・設定の本文の上の余白と同じ)。取得中から表示への切り替えでも同じ枠なので、ヘッダーは動かない。`BackLink`は引数の遷移元(`RoundOrigin`)から行き先を`originPathOf`で決め、文言は「戻る」だけ(`aria-label`は付けず、戻り先を含めない)。`useRoundOrigin()`は現在のURLの検索部から`roundOriginOf`で遷移元を返す。詳細の枠は静的に生成するため、サーバー描画と水和は空の検索部(ホーム)で描き、水和の後にブラウザのURLを読む(`useSyncExternalStore`)。取得中・見つからない枠でも同じ遷移元を使う。
- 遷移元(`?from=history`): 点数一覧のカードだけが詳細へのリンクに付ける(`roundPath(id, "history")`)。ホームのカードと、ラウンドの開始画面からの開始(`round-start.ts`)は付けず、ホームとして扱う。経路表に`ROUND_ORIGIN_PARAM`・`ROUND_ORIGIN_HISTORY`と`roundPath`、`domain/round-routes.ts`に`RoundOrigin`・`roundOriginOf`(値が`history`と完全に一致するときだけ点数一覧)・`originPathOf`を置く。戻り先は経路表の定数からだけ作り(ホームは`ROUNDS_HOME_PATH`、点数一覧は戻りの印の付いた`ROUNDS_HISTORY_RETURN_PATH`。印の意味は`rounds/history`)、値をそのまま遷移先にしない。詳細の戻るリンクと、詳細での削除の後の移動(`round-leaving.ts`)は、どちらもこの戻り先を使う。`returnTo`は検索部を含めて運ぶため、サインインし直した後も遷移元つきの詳細へ戻る。ServiceWorkerの枠の判定とrewriteはパスだけを見るため、クエリつきのURLも同じ枠で開く。
- `features/rounds/ui/scorecard-client.tsx`（Client Component）: スコアカードの枠を組み立てる。`RoundDetailFrame`に、ラウンド名(`RoundNameEditor`)を`title`として、プリセット保存(`SavePresetDialog`)とラウンドのメニュー(`RoundMenu`)を`actions`として渡し、本文領域に、スクロール領域(`<main>`。詳細の唯一のスクロールの入れ物)と下端の枠(`BottomFrame`)の縦の列と、横向きの右のパネル(`KeypadPanel`)を横に並べた行(`h-full`)を置く。テンキーはどちらの向きもヘッダーの下にある。
- `features/rounds/ui/use-scorecard.ts`: `state`(保存の完了前の操作を含む記録から導いた`shots`と距離の構成)を窓口の画面の値(`RoundScreen`)から受け、画面のフック(指しているマス、テンキー、取り消しの列、距離の編集)を束ねる。
- `features/rounds/ui/round-config-panel.tsx`、`round-summary-bar.tsx`: ラウンドの設定のカード(カードの枠と編集のダイアログを1つの部品に持つ)、合計の帯(領域の中)。
- `features/rounds/ui/distance-section.tsx`: 距離ごとのカード(見出し、編集、小計、エンドの行)。
- `features/rounds/domain/scorecard-scoring.ts`: 距離とラウンドの集計、エンドの小計を求める純粋関数。
- 所有者でないラウンド(読むだけ): 詳細の問い合わせは`round_owners(user_id)`を絞らずに埋め込み、RLSで読めるラウンド(仲間が所有者の入力中・完了のラウンド)を返す(`rounds/sharing`)。`baseOfServerRound(round, userId)`は、`round_owners`に自分が無いとき`RoundRow.readOnly`を`true`にし、`selectRoundState`は`RoundState.readOnly`(`tables.round.readOnly === true`)を返す。作成の操作から作る表は`readOnly: false`である。`scorecard-client.tsx`は`readOnly`のとき、ラウンド名を編集できない文字にし、ラウンドのメニュー、設定・距離の編集と距離の追加、マスの指し示しとテンキー、取り消し・やり直し、完了の帯を出さない。プリセット保存は出す。入力中でも完了でも同じで、入力中のラウンドでも最初の空のマスを指さず、テンキーを展開せず、距離が無くてもラウンド編集ダイアログを開かない。開いている間に、ほかの人が記録しても表示に反映しない(読むだけのベースは保持・一括の取得の対象でないため。開き直すと取得し直して反映する)。
- ベースに反映されていない操作が残らない読むだけのベースは、端末に保存しない。保持の規則`keepsRoundBase`(`round-retention.ts`)は、入力中であることを保持の理由にするのを`readOnly`でないときに限る(`!readOnly && 入力中 || ベースに反映されていない操作が残る`)。ベースに反映されていない操作が残る組は、`readOnly`でも今のとおり保持する(`rounds/sync`の「ベースに反映されていない操作が残る組は必ず当たる。」を保つ。所有者でなくなった利用者の未送信の操作を消さず、送信してサーバーの拒否で片付ける)。ホームの入力中の一覧(`localRoundsList`)も`readOnly`のベースを除く。仲間の入力中のラウンドを開いても、端末の保持・一括の取得の対象にならず、ホームにも出ない。

## ファイルと層

詳細の画面の部品の置き場である。`app/(main)/rounds/[id]/`には`page.tsx`と`page.test.tsx`だけが残る。

| ファイル | 層 |
| :--- | :--- |
| `app/(main)/rounds/[id]/page.tsx` | 入口(サーバー専用の宣言を持ち、クライアントの部品を描くだけ) |
| `app/root-client-entry.tsx` | 入口(完了と保存の手続きと遷移の`replace`を生成する) |
| `features/rounds/ui/round-detail-client.tsx`、`round-detail-frame.tsx`、`back-link.tsx`、`use-round-origin.ts` | ui(取得の表示の切り替え、ヘッダーを含む詳細の枠、戻るリンクと遷移元の読み取り) |
| `features/rounds/ui/scorecard-client.tsx`、`round-summary-bar.tsx` | ui(スコアカードの組み立て、合計の帯) |
| `features/rounds/ui/round-config-panel.tsx`、`round-menu.tsx`、`save-preset-dialog.tsx`、`save-preset-dialog-state.ts` | ui(設定のパネルと編集のダイアログ、メニューと削除の確認、保存のダイアログの描画と状態) |
| `features/rounds/ui/distance-section.tsx`、`distance-edit-fields.tsx`、`distance-fields.tsx`、`use-distance-draft.ts`、`target-face-picker.tsx`、`end-row.tsx` | ui(距離のカード、距離の編集のダイアログと操作、編集フォームの欄の描画、編集フォームの下書きと検証・保存・削除、的の選択、エンドの行) |
| `features/rounds/ui/keypad-buttons.tsx`、`keypad-panel.tsx`、`bottom-frame.tsx`、`complete-round-bar.tsx` | ui(テンキー、横向きのパネル、縦向きの下端の枠、完了の帯と確認) |
| `features/rounds/ui/use-scorecard.ts`、`use-round-screen.ts`、`use-score-history.ts`、`use-shot-input.ts`、`use-reconciled-pointer.ts`、`use-distance-editing.ts`、`use-keypad.ts`、`scroll-to-pointer.ts` | ui(画面の状態と操作) |
| `features/rounds/ui/color-tone.ts` | ui(16進の色から文字色と薄い色を求める計算。使い手はラウンドの機能だけ) |
| `features/rounds/domain/shot-cell.ts`、`shot-pointer.ts`、`score-history.ts`、`shot-operations.ts` | domain(マスの型と鍵、指すマスの遷移、取り消しの列、矢の操作の組み立て) |
| `features/rounds/domain/round-progress.ts` | domain(完了の確認、状態を変える操作、入力中へ戻すかの判定`reopeningRequired`、削除の操作) |
| `features/rounds/application/round-editing.ts` | application(追記。完了のラウンドの編集で、続けて入力中へ戻す操作を積む) |
| `features/rounds/domain/distance-config.ts`、`distance-operations.ts`、`target-face-filter.ts`、`position-key.ts` | domain(距離の設定の検証、距離の操作、的の絞り込み、位置キー) |
| `features/rounds/domain/preset-save.ts`、`ring-color.ts`、`round-routes.ts`、`write-result.ts` | domain(保存するプリセットの内容、リング色、経路の判定、書き込みの結果と失敗の種類) |
| `features/rounds/application/round-leaving.ts`、`preset-saving.ts` | application(完了、削除、削除して離れる。プリセットの保存) |
| `features/rounds/application/preset-commands.ts`、`unique-ids.ts` | application(約束`PresetCommands`、`UniqueIds`) |
| `features/rounds/application/round-window.ts`、`round-window-entry.ts` | application(詳細の窓口。詳細の購読と、端末内の入力中一覧の購読) |
| `preset-commands.ts`、`browser-unique-ids.ts`、`rounds-db-schema.ts` | infrastructure(遷移、保存の書き込み、IDの払い出し、保存の関数) |

集計は、点数を入力するたびにクライアントで再計算し、サーバーへ問い合わせない。
取得の結果は`ScorecardClient`へ渡し、以降の更新は楽観的UIと操作の列で行って、再取得を待たない。
ベースと操作の列は組として持ち、列を`seq`順に`applyOperations`でベースへ重ね、`selectRoundState`で画面の状態にする。読み込み時と操作時で同じ関数を使う。確定した操作は、ベースの`revision`が確定した`revision`以上なら列から外れる(`rounds/sync`)。重ね合わせは冪等で、二重の適用は結果を変えない。
`data-hydrated`はスコアカードの根にだけ付け、E2Eはこれを待つ。
静的化は、`next build`の出力が`● /rounds/[id]`・`└ /rounds/_`になり、`.next/server/app/rounds/_.html`にユーザー・ラウンドのデータが含まれないことで確かめる。

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 入力と表示を`/rounds/[id]`の1画面にまとめ、独立した集計画面を設けない | 入力後も同じ画面で内訳を確認できるようにするため | 集計だけを見る用途が増えたとき |
| ヘッダー（共用の枠、線を含めて45px）と完了の帯はスクロール領域の外に置き、ラウンドの結果（`top-0`）と距離の結果（`top-8`）は領域の中でstickyにして重ねずに並べる | 長いスコアカードでも合計を見られるようにするため。結果の帯は設定のカードと結合した見た目、距離の結果は距離ごとの範囲で固定されるため、領域の外へ出さない | 固定要素の高さを変えるとき(領域の中の固定表示は`data-sticky-inset`を付ければ指すマスへの追従が見込む) |
| 最高点数・X数を、的のリング構成から動的に求め、Xのない的は最高点数と次の点数を表示する | 6点的やコンパウンドの40cm的など、標準の10点的以外にも対応するため。Xの有無を固定とした集計は採らない。詳細: #418 | 的の種類を増やすとき |
| 表示の順を「最高点数/X数」にし、X数は`score_str`で数える | Xのない的でも最高点数が先頭にあるほうが読みやすいため、「X数/最高点数」の順をやめた。`score_int`だけではXと10を区別できない | 最高点数とX数の並びを利用者が選べるようにするとき |
| ラウンド全体の最高点数・X数は、全距離で一致するときだけ表示する | 的が異なる距離を足した最高点数・X数は意味を持たないため | 的が異なる距離の集計を定義するとき |
| 印の無い距離（フィールド）は、的に存在しない点数を数えない | フィールド的に10点・Xなどがないため | フィールド的に10点・Xなどの点数を設けるとき |
| ページを静的な枠にし、ラウンドをクライアントで取得する。更新は楽観的UIと操作の列で行う | オフラインでも枠を出し、取得の失敗を枠内で区別するため。書き込みの完了を待たずに反映するため。詳細は`rounds/sync`、#648 | 取得をサーバーで行う必要が出たとき |
| `generateStaticParams`で`[{ id: "_" }]`だけを返し、`dynamicParams = false`にする | `/rounds/<ID>`はnext.configのrewriteで`/rounds/_`へ向くため未知のIDは動的ルートに届かず、IDごとのHTMLが永続化され続けるのを防ぐ。オンラインの未知のIDも枠が返り、見つからないは枠内に出す | rewriteをやめるとき |
| `data-hydrated`を枠の状態に付けず、取得後のスコアカードにだけ付ける | 枠に付けると、E2Eの待ちが取得の完了より先に解け、状態を前提にする操作が競合するため | E2Eの待ちの方式を変えるとき |
| 表示の規則(入力中と見せる)と保持の規則(オフラインで開ける)を分ける | 未送信の操作が残る完了のラウンドのように、入力中と見せずに保持するラウンドがあるため。表示は状態だけで決め、保持は状態とベースに反映されていない操作で決める | 保持と表示を同じ規則にしたいとき |
| 一括の取得の対象を、入力中のラウンドと、端末に保持するラウンドにする。契機は、認証イベント(`INITIAL_SESSION`・`SIGNED_IN`でセッションがあるとき)、`online`、見える状態になったときで、時間の値は使わない | 他端末で作成し記録したラウンドを、この端末で一度も開かなくても、オフラインで開けるようにするため。完了で送信済みのラウンドは対象にしないため、端末の保存量が入力中の数で抑えられる | 放置された入力中のラウンドの保持の上限が要るとき |
| 一括の取得で、端末のラウンドのIDを50件ごとの取得に分け、どれかが失敗すれば全体を失敗とする | IDはGETのURLに載るため、全件を1回に並べると保持の件数に比例して伸び、ゲートウェイが414で拒むため。一部の成功を反映すると、返らなかった保持のラウンドが削除の印になるため。POSTのRPCへ移す案は、ネスト取得と認可をDBの関数で作り直す必要があるため採らない | 保持の件数に上限を設けるとき、またはゲートウェイのURL長の上限が分かったとき |
| 的の保存分が全く無い間は、ラウンドの内容を出さない。窓口が的を個別に取得し、保存済みを使う | 的の無い間は、テンキーがMだけ、玉がMの色になり、未確定の操作も的で判定できない。このため、的の保存分が全く無い間は内容を出さない。的は配布でしか変わらないため、件数や版で最新性を確かめない | 利用者が的を作れるようにするとき |
| 完了、削除の遷移を共有の技術の約束(`PageNavigation`。`lib/page-navigation`)で表し、窓口に持たせる。戻るリンクは通常のリンクである | 保存の後に進む順序を手続きに置き、画面が遷移の実装を持たないため(R3) | 画面ごとに異なる遷移の方法が要るとき |
| 遷移元をURLのクエリ(`?from=history`)で運び、ブラウザの戻る(`history.back`)には委ねない | 履歴の長さや外部ページの履歴を判定できず、再読み込み・別のタブ・サインイン後の復帰で戻り先が変わるため。URLなら`returnTo`が検索部ごと運ぶ | 遷移元の種類が増えるとき |
| ラウンド詳細・距離詳細の設定を閉じるボタンの文言は、共通キー`confirm`(「確定」)にし、プリセットの保存の確認(`save-preset-dialog.tsx`)は`save`(「保存」)のままにする | 設定の入力を確定する操作で、名前をつけてプリセットに残す操作とは別のため。1つのキーで3か所を一括に変えると、プリセットの保存も変わるため、キーを分ける | 確定と保存の語を統一するとき |
| IDの払い出しを手続きの入れ物の`ids.next`から受ける | 乱数を画面が直接読まず、手続きが約束から読むため。操作の組み立てを全て手続きへ移す案は、`SyncOperation`(同期の契約の型。`eventId`が必須)のほかに下書きの型を足し、同じ操作を表す型が2つになるため採らない | 操作の組み立てを手続きへ移すとき |
| 導出の初期値を取得の中で求め、`ScorecardClient`のマウント後には行わない | サーバーの値が一瞬見えるちらつきを避け、最初に指すマスが未送信の矢を含む状態で決まるようにするため | 取得と重ね合わせを分ける必要が出たとき |

## 制約と未対応

- `RoundRow.readOnly`を持たない旧い保存のベースは、読むだけでないとして扱う。`readOnly`を足す前に保存したベースは所有者のラウンドだけ(保持の一括の取得が所有者で絞り、詳細の取得も所有者のラウンドだけを返していた)のため、保存の版(`DB_VERSION`)は上げない。
- 準備完了でない間(購読の前、読み込み中、存在しない、取得できない)の窓口の`append`は、例外にする。画面の部品は準備完了の間にだけ操作するため、実際には起きない。完了・削除・作成の追記は`hub.append`を直接呼ぶ。
- ラウンドの結果の最高点数・X数は、的が異なる距離を含むラウンドでは表示しない。
- 本書の「的の一覧の保存分」は、取得のselect文字列が現行と一致する保存を指す。一致しない保存は無いものとして扱い、アプリのコードの更新だけでは取得・保存の完了にならない(`../design.md`の「制約と未対応」)。
- オフラインのときは、端末が保持するラウンド(読むだけでない入力中のラウンドか、ベースに反映されていない操作が残るもの)だけが開ける。保持しないラウンドは取得できず、未送信の操作の楽観値も表示されない(的の一覧の保存分がある、作成が未確定のラウンドを除く)。オンライン復帰（`online`イベント）で自動再取得され、操作の列が重ねられて表示される。
- 最後の取得の後に他端末で削除・完了・記録されたラウンドは、オフラインの間は取得時点の状態で表示する(古さの注意書きは出さない)。取得時点のベースに未送信の操作を重ねる。
- 最後に取得に成功した後に配布で追加された的は、保存分で開いた詳細の一覧に無い。距離がその的を参照するときは、的が保存されるまで、その距離に「的データを取得できません」を出し、キーはMだけになる。開いた詳細が保存済みの的で足りないとき、窓口が立ち上がりに1回だけ的を個別に取得し(足りない状態が解消しない間は繰り返さない)、的が保存されて参照する的が全て揃うと、画面の的が保存済みに替わって表示が更新される(以降の点数の検証と導出も新しい的を使う)。的の取得が失敗した後に常駐の一括が的を保存しても、そのラウンドの記録に変化が無い限り、窓口は表示を更新しない。
