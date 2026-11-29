# rounds/shooters 設計

## 概要

各ラウンドの射手を、射手の表`round_shooters`の行として持ち、ラウンド内の番号(`shooter_number`)で区別する。
矢と矢の変更履歴は、射手を番号で指す。番号は記録する人が選び、DBは採番しない。
射手を選ぶ画面は持たず、画面が射手を決めて指定する。射手の行を作る操作と、番号の利用者を変える操作は、全て専用の変更履歴`round_shooter_events`に、ほかの変更履歴と同じ形(射手の表と同じ列に効いた後の値、種別`CREATED`・`UPDATED`)で残す。番号の割り当てと外すは、記録と同じく操作のIDを持つ書き込みとしてDBに用意する。2つの番号の利用者を入れ替えることは、外すことと割り当てることの組み合わせで行い、専用の操作は持たない。

## 構成とデータの流れ

パスは`apps/web/src/features/rounds/`からの相対である。

| ファイル | 責務 |
| :--- | :--- |
| `domain/sync-events.ts` | 矢の記録の操作は射手番号を必ず持つ。射手の追加の操作`shooter.added`は番号と操作のIDを持つ。ラウンドの作成の操作`round.created`は射手1の操作のIDを持つ |
| `domain/score-history.ts` | 取り消しの列が、前後の矢の状態とともに射手番号を持つ |
| `domain/shot-operations.ts` | 画面が指定する射手の決定と、矢の記録・射手の追加の操作の組み立て |
| `domain/round-tables.ts`、`scorecard-types.ts` | 射手の一覧(番号と利用者)と、各マス(取り消し済みを含む)の射手番号を持つ |
| `domain/round-op-apply.ts` | 指定された射手を書く。射手の追加は、同じ番号が無いときだけ一覧へ足し、既にある行は変えない |
| `domain/round-op-conflicts.ts`、`op-plan.ts` | 同じ番号の射手の追加が確定するまで、その番号の矢の記録を送らない |
| `domain/round-base.ts`、`round-retention.ts` | 射手の追加の反映の判定と、ベースの新旧の判定(`rounds/sync`) |
| `domain/round-view.ts`、`ui/use-shot-input.ts` | 取り消し済みを含むマスの射手を入力へ渡し、記録・戻る・進むの操作に射手を指定する |
| `infrastructure/round-op-transport.ts` | 射手番号を`record_shots`へ、射手の追加を操作のIDとともに`add_round_shooter`へ、ラウンドの作成の射手1の操作のIDを`create_round`へ送る |
| `infrastructure/round-queries.ts` | 射手の一覧(`round_shooters(shooter_number, user_id)`)と矢の射手番号を数値で取得する |
| `supabase/migrations/20261129040001_round_owners.sql` | 射手の表の定義、制約、射手のRPC |

### データ

- 列と制約は`docs/erd.md`に置く。索引`round_shooters(user_id)`と、`shots`・`shot_events`の`(round_id, shooter_number)`の索引を持つ。
- 利用者に紐づかない射手は、アカウントの無い人として加えた行と、紐づけを外した行を区別しない。
- 番号は1〜2147483647で、DB、RPC、端末の保存のいずれでも数値として扱う。

### 画面が指定する射手

- 一度も記録していないマスは、操作する所有者が結び付く番号を指定する。番号を持たない所有者には番号が無く、記録しない。
- 記録済みと取り消し済みのマスは、そのマスの射手番号を指定する。

### DBの契約

関数は`SECURITY DEFINER`で`postgres`が持ち、`search_path`を固定する。
番号の引数は`jsonb`の値で受け、値が無い、JSONの数値でない、1未満、2147483647超、整数でないものは`PT422`である。数値は`numeric`で検査してから`integer`へ変換する(`2.0`と`2e0`は受理する)。

- `record_shots`: 各要素の`shooter_number`は必須で、省略を補わない。対象ラウンドは距離から決める。ラウンドの`round_shooters`に無い番号は`PT403`で拒否する。紐づかない射手と、ほかの所有者の番号も指定できる。指定された番号を、距離の`round_id`とともに`shots`と`shot_events`へ保存する。
- `record_shots`の判定の順: 入力の形(`PT422`)、距離があるときの認可(`PT403`)、距離の有無(`MISSING`)、同じ`event_id`の再送(記録した結果を返し、射手を変えない)、ラウンドと距離の削除(`DISABLED`)、射手、構成と点数(`UNFIT`)。効いた記録の`applied_fields`は`score`と`shooter_number`である。
- `clear_shots`: 射手番号を変えず、取り消しの履歴にも同じ番号を保存する。
- `add_round_shooter(p_event_id uuid, p_round_id uuid, p_shooter_number jsonb DEFAULT NULL)`: 判定の順は、入力の形(`PT422`)、操作者の`users`の行とラウンドのロック(`FOR UPDATE`)、ラウンドの有無(`applied: false`、`MISSING`)、呼び出し元が所有者か(`PT403`)、削除済み(`applied: false`、`DISABLED`)。番号が無ければ利用者に紐づかない射手を足して`CREATED`を記録し、あれば何も変えない。`{revision: null, applied: true, reason: null}`を返す。

#### 射手の変更履歴

`round_shooter_events`は、射手の行を作るたびに`CREATED`、番号の利用者(`user_id`)を変えるたびに`UPDATED`を1行記録する。`user_id`には効いた後の値(外れたときはNULL)を持つ。記録のたびに番号の行の`revision`を進め(作るときは1)、同じ値を変更履歴の`revision`にする。

| 経路 | 種別 | `user_id` | `event_id` | `author_id` |
| :--- | :--- | :--- | :--- | :--- |
| `create_round`(射手1) | `CREATED` | 作成者 | 端末が作る`p_shooter_event_id` | 呼び出し元 |
| `add_round_shooter`(番号が無いとき) | `CREATED` | NULL | 端末が作る`p_event_id` | 呼び出し元 |
| `assign_round_shooter` | 番号の行を作るとき`CREATED`、それ以外`UPDATED` | 割り当てた利用者 | 端末が作る`p_event_id` | 呼び出し元 |
| `unassign_round_shooter` | `UPDATED` | NULL | 端末が作る`p_event_id` | 呼び出し元 |
| `leave_round`(呼び出し元が番号を持つとき) | `UPDATED` | NULL | 端末が作る`p_event_id` | 呼び出し元 |
| `purge_account`(残るラウンドで、削除する人が番号を持つとき) | `UPDATED` | NULL | サーバーが作る | 削除済みの利用者 |

- `leave_round`と`purge_account`は、所有者の行を消す前に、その人の番号の`user_id`をNULLにして記録する。番号、矢と履歴の射手は変えない。`round_shooters`の`(round_id, user_id)`の外部キーは`ON DELETE NO ACTION`で、記録せずに所有者の行を消す経路は拒否される。
- ほかの変更履歴と同じく、変更履歴の行ごとに端末がIDを作って渡す。例外はアカウント削除で、端末から送られないためサーバーが作る。`create_round`は射手1の行の分の`p_shooter_event_id`を、ラウンドの分の`p_round_event_id`とは別に受け取る(距離ごとのIDと同じ形)。
- `create_round`の`p_shooter_event_id`は、NULLか既に使われていれば`PT422`(距離ごとのIDと同じ)。`add_round_shooter`・`leave_round`の`p_event_id`は、NULLなら`PT422`で、変更履歴を書くときだけ使う。
- 送り直しの見分けは、割り当てと外すは`p_event_id`、`create_round`は今までどおり`p_round_event_id`で行う。`add_round_shooter`は番号の有無、`leave_round`は所有者の行の有無で2度効かない。

#### 割り当てと外す

割り当てと外すは、記録と同じく端末が作る操作のID(`p_event_id`)を持つ書き込みで、効いた操作を上の射手の変更履歴に記録する(矢の`shots`と`shot_events`と同じ形)。
端末は、矢と同じく、返った`revision`と取得した番号の`revision`を比べて取り込まれたかを判断できる(端末の保存と送信は画面と一緒に作る)。1つの操作が変える番号の行は1つである(置き換えは同じ番号の行、外すは相手の番号の行)。

| RPC | 操作ごとの判定と変更 |
| :--- | :--- |
| `assign_round_shooter(p_event_id uuid, p_round_id uuid, p_shooter_number jsonb DEFAULT NULL, p_user_id uuid DEFAULT NULL)` | 相手が所有者でなければ`PT403`。相手が既に番号に結び付いていれば効かない(同じ番号でも)。それ以外は、番号が無ければ相手の射手を足し、利用者に紐づかない射手なら相手を結び付け、ほかの利用者が結び付いていれば相手に置き換える(前の人は番号を持たない所有者になる) |
| `unassign_round_shooter(p_event_id uuid, p_round_id uuid, p_user_id uuid DEFAULT NULL)` | 外す相手を利用者で指す。相手が番号に結び付いていれば、その番号の`user_id`をNULLにする。結び付いていなければ(ラウンドから外れた人を含む)効かない(ほかの人が結び付いた番号は変えない) |

- 番号と相手の引数は既定値`NULL`を持ち、省略やNULLは本体の入力の形の検査で`PT422`にする(`add_round_shooter`の番号と同じ)。
- 判定の順(`update_round`と同じ形): 入力の形(`PT422`)、操作者の`users`の行の`FOR KEY SHARE`、ラウンドの`FOR UPDATE`、ラウンドの有無(`applied: false`、`MISSING`)、呼び出し元が所有者か(`PT403`)、同じ`p_event_id`の再送(`round_shooter_events`にあれば記録した`revision`を返し、何も変えない)、削除済み(`applied: false`、`DISABLED`)、割り当てでは相手が所有者か(`PT403`)、操作ごとの判定、変更。
- 効いた操作: 上の表のとおり記録し、`{revision, applied: true, reason: null}`を返す。
- 効かない操作(番号を持つ相手の割り当て、番号を持たない相手を外す): どこにも記録せず、`revision`を変えず、`{revision: null, applied: false, reason: 'INVARIANT'}`を返す。
- ラウンドの行を`FOR UPDATE`で取るため、同時の割り当ては保存の順に効く。

- アカウント削除は、`round_shooter_events`の`author_id`と`user_id`も「削除済みの利用者」に置き換え、消すラウンドの`round_shooter_events`を消す(`auth/delete-account`)。
- 実行権限: 射手を変えるRPCは`PUBLIC`・`anon`から剥奪して`authenticated`へ付与する。トリガー関数は`PUBLIC`・`anon`・`authenticated`から剥奪する。

### 同期

矢の記録は点数と射手を1つの操作で保存し、同じマスは射手を含めて後に保存された内容になる(`rounds/sync`)。
番号は端末で操作を作る時点で決まり、サーバーで変わらないため、未送信の操作と取り消しの列の射手を付け替える処理は無い。
割り当てと外すは、通信できない間の操作が後から届いても、届いた時点の状態で上の決まりで判定する。端末に保存して送る処理(`SyncOperation`の種類、表示への反映、送信、取り込みの判断)は、割り当ての画面と一緒に作る。

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 射手を所有者と別の表に持ち、番号の利用者を所有者の行への外部キーにする | 番号を持たない所有者と、後からの割り当て・外すを表せ、番号の利用者が所有者であることと1人1番号を制約だけで保てるため。所有者と射手を1つの表に持つ案は、割り当てと外すたびに所有者の行を移す必要があるため採らない | 1人の利用者が1つのラウンドで複数の番号を持つとき |
| ラウンドから外れるときとアカウント削除は、所有者の行を消す前に番号の利用者を外して記録し、外部キーは`ON DELETE NO ACTION`にする | 射手の行の全ての変更を変更履歴に残すため。外部キーで自動で外す形は変更履歴と版を残せず、記録せずに外す経路を残さないため外部キーでは外さない | 外れ方によって番号の扱いを変えるとき |
| 矢は射手を番号で指す | 外部キーだけで同じラウンドの射手の存在を検査でき、端末が選んだ番号がそのまま使えるため | 番号を後から振り直す要求が出たとき |
| 矢の記録で射手を必須にし、DBが補わない | 誰の記録でも指定した射手の矢にするため | 射手を指定しない入力の要求が出たとき |
| 古い端末の射手の指定を補正も拒否もしない | 同じマスは後に保存した内容にする同期の規則に合わせるため | 射手の付け替えを古い操作から守る要求が出たとき |
| 射手の行の作成と変更を全て専用の変更履歴`round_shooter_events`に、ほかの変更履歴と同じ形で記録し、番号の行の`revision`を進める | 記録と同じく通信できない間に行えるよう、端末が版で取り込みを判断でき、同じ操作の再送が再び効かないようにするため。矢と同じく対象(番号)ごとに版を持ち、ラウンドの変更履歴と版を混ぜない。版を進めない形は、番号の利用者が後から変わるため、取得した内容から取り込みを判断できず採らない | 割り当ての取り込みの判断の方式を変えるとき |
| 外す操作は番号でなく利用者を指す | 古い端末の外す操作が、その端末が見ていなかった利用者を外さないため | 番号を対象にした外す操作が要るとき |
| 番号の引数と要素を`jsonb`の値で検査し、操作の内容から作る引数に既定値`NULL`を持たせる | 型の変換の失敗や、引数の省略で関数が見つからない応答より先に`PT422`で拒否し、送信器が破棄して再送し続けないようにするため | RPCの入力の検査の方式を変えるとき |

## 制約と未対応

- 射手・番号・名前を選ぶ画面と表示は無い。射手の追加は、操作の組み立て・保存・送信の口だけを持つ。割り当てと外すはDBの操作だけで、端末に保存して送る処理は無い。
- 番号を持たない所有者が画面で一度も記録していないマスへ書いても、記録しない。
- 射手を一覧から削除する操作は無い。射手の行はラウンドの物理削除でだけ消える。
