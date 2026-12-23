# 実体関連図

DBの実体(表)の意味、実体の間の関係、各表の列、複数の機能にまたがるデータの規則を書く。

## 実体

| 実体 | 意味 |
| :--- | :--- |
| `users` | 利用者。認証のアカウントと1対1で対応し、ほかの利用者に見せる名前を持つ。「削除済みの利用者」という特別な1行があり、削除したアカウントが残した操作の履歴は、操作した人としてこの行を指す。この行の利用者でサインインすることはできない |
| `rounds` | ラウンド。1回の練習や試合の記録の単位で、区分(練習か試合か)、種別、弓種、天気、風、状態(入力中か完了か)、種類(距離を持つラウンドか近射か)を持つ。近射のラウンドは距離を持たず、射数を持つ(`rounds/aggregate-input`) |
| `round_invites` | ラウンドの招待コード(`rounds/co-ownership`) |
| `round_owners` | ラウンドの所有者(`rounds/co-ownership`)と、所有者が持つ射手の番号(`rounds/shooters`) |
| `distances` | ラウンドの中の1つの距離と、その構成(エンド数、1エンドの射数、的)、入力方式(素点入力か小計入力か)、小計入力の距離で入力した小計 |
| `shots` | 1つのマスに記録した矢の点数と、その矢の射手の番号、着弾位置(`rounds/shot-position`)。マスは、1本の矢を記録する枠で、距離、エンド、マスの番号で決まる。マスの番号が、そのエンドの中で矢を射った順を表す |
| `round_events`、`distance_events`、`shot_events` | ラウンド、距離、矢への変更の履歴 |
| `round_owner_events` | 所有者の変更の履歴(`rounds/co-ownership`) |
| `teams`、`team_members`、`team_invites` | チーム、チームのメンバーとその権限(管理者かメンバーか)、チームの招待コード(`teams/requirements.md`) |
| `target_faces`、`target_face_spots`、`target_face_rings` | 的、的の中のスポット(1枚に3つの的が並ぶ三つ目の的では3つ)、スポットの中の点数の帯 |
| `preset_rounds`、`preset_distances` | ラウンドの構成のプリセットと、その距離の構成。所有者の無いプリセットは公式のプリセットで、全員が使える(`rounds/preset`) |

```mermaid
erDiagram
    users ||--o{ round_owners : "所有する"
    rounds ||--|{ round_owners : "所有される"
    rounds ||--o| round_invites : "招待コードを持つ"
    rounds ||--o{ distances : "持つ"
    distances ||--o{ shots : "マスごとに持つ"
    target_faces ||--o{ distances : "使われる"
    rounds ||--o{ round_events : "変更の履歴"
    rounds ||--o{ round_owner_events : "所有者の履歴"
    distances ||--o{ distance_events : "変更の履歴"
    distances ||--o{ shot_events : "マスの変更の履歴"
    users ||--o{ round_events : "操作する"
    users ||--o{ distance_events : "操作する"
    users ||--o{ shot_events : "操作する"
    users ||--o{ round_owner_events : "操作する・対象になる"
    teams ||--|{ team_members : "持つ"
    users ||--o{ team_members : "所属する"
    teams ||--o| team_invites : "持つ"
    target_faces ||--o{ target_face_spots : "持つ"
    target_face_spots ||--o{ target_face_rings : "持つ"
    users ||--o{ preset_rounds : "個人のプリセットを持つ"
    preset_rounds ||--o{ preset_distances : "持つ"
    target_faces ||--o{ preset_distances : "使われる"

    users {
        uuid id PK "auth.users.idと同一。認証のアカウントと1対1で対応する。削除済みの利用者は00000000-0000-4000-8000-000000000001"
        string name "利用者の名前 [NULLABLE: null=名前を決めていない] [CHECK: <> ''] [決めた後はNULLに戻せない(トリガー)]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    rounds {
        uuid id PK "サロゲートID"
        string name "タイトル（例: 第2回紅白戦、自主練） [CHECK: 50文字以下]"
        date date "記録日"
        string format "種別 [CHECK: outdoor / indoor / field]"
        string bow_type "弓種 [CHECK: recurve / compound / barebow]"
        string category "区分 [NOT NULL] [DEFAULT: practice] [CHECK: practice(練習) / match(試合)]"
        string weather "天気 [NULLABLE: null=未設定] [CHECK: sunny(晴) / cloudy(曇) / light_rain(小雨) / rain(雨) / snow(雪)]"
        string wind "風 [NULLABLE: null=未設定] [CHECK: calm(無) / weak(弱) / medium(中) / strong(強)]"
        string status "状態 [NOT NULL] [DEFAULT: in_progress] [CHECK: in_progress / completed]"
        string mode "種類 [NOT NULL] [DEFAULT: target] [CHECK: target(距離を持つ) / blank_bale(近射)]"
        bigint arrow_count "近射の射数 [CHECK: 0〜720] [CHECK: mode=blank_bale のときだけ非NULL]"
        timestamp disabled_at "論理削除時刻 [NULLABLE: null=有効、値あり=無効]"
        timestamp created_at "作成時刻。記録を複製して作ったラウンドは、複製元の作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    round_owners {
        uuid round_id PK, FK "対象ラウンド [PK: (round_id, user_id)] [削除は連鎖]"
        uuid user_id PK, FK "所有者 [利用者の削除は連鎖しない] [CHECK: 削除済みの利用者でない]"
        bigint shooter_number UK "射手の番号 [NULLABLE: null=番号を持たない] [CHECK: 1〜4] [UK: (round_id, shooter_number)]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    round_invites {
        uuid round_id PK, FK "対象ラウンド [削除は連鎖]"
        string code UK "招待コード [NOT NULL] [UK] [暗号学的乱数から作るCrockford Base32の12文字]"
        timestamp expires_at "有効期限 [NOT NULL] [期限ちょうどは切れ]"
        timestamp created_at "作成時刻 [NOT NULL] [DEFAULT: now()]"
        timestamp updated_at "最終更新時刻 [NOT NULL] [DEFAULT: now()] [更新時に設定]"
    }
    teams {
        uuid id PK "サロゲートID"
        string name "チームの名前 [NOT NULL] [CHECK: <> '']"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    team_members {
        uuid team_id PK, FK "チーム [PK: (team_id, user_id)] [削除は連鎖]"
        uuid user_id PK, FK "メンバー [利用者の削除は連鎖しない] [CHECK: 削除済みの利用者でない]"
        string role "チームの中の権限 [NOT NULL] [DEFAULT: member] [CHECK: admin / member]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    team_invites {
        uuid team_id PK, FK "チーム [削除は連鎖]"
        string code UK "招待コード [NOT NULL] [UK] [暗号学的乱数から作るCrockford Base32の12文字]"
        timestamp expires_at "有効期限 [NULLABLE: null=無期限] [期限ちょうどは切れ]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    distances {
        uuid id PK "サロゲートID"
        uuid round_id FK, UK "対象ラウンド [UK: (round_id, id)]"
        string position_key "ラウンド内の並び順を表す可変長キー。重複を許し、同じキーはIDで順序を決める。表示番号は(position_key, id)順から導出"
        bigint distance "距離（m） [CHECK: > 0, <= 100] [NULLABLE: is_marked=falseの場合]"
        bigint total_ends "総エンド数 [CHECK: > 0, <= 60]"
        bigint arrows_per_end "射数/エンド(1エンドあたりに射つ数) [CHECK: > 0, <= 12]"
        uuid target_face_id FK "使用する的"
        boolean is_marked "距離が判明しているか [true=距離が判明している、false=距離不明] [trueならdistanceは必須]"
        string mode "入力方式 [NOT NULL] [DEFAULT: shots] [CHECK: shots(素点入力) / total(小計入力)]"
        bigint total "入力した小計 [NULLABLE: null=未入力] [CHECK: >= 0] [CHECK: mode=total か NULL] [上限(エンド数×射数/エンド×的の最高点)はRPCが保つ]"
        timestamp disabled_at "論理削除時刻 [NULLABLE: null=有効、値あり=無効]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    shots {
        uuid round_id FK "対象ラウンド [NOT NULL] [FK: (round_id, distance_id)]"
        uuid distance_id PK, FK "所属する距離 [PK: (distance_id, end_number, shot_number)] [FK: (round_id, distance_id) → distances、削除は連鎖]"
        bigint end_number PK "距離内で何番目のエンドか [PK: (distance_id, end_number, shot_number)] [1以上、エンド数以下(RPCが判定する)]"
        bigint shot_number PK "エンド内のマスの番号で、その矢の射順 [PK: (distance_id, end_number, shot_number)] [NOT NULL] [CHECK: >= 1] [射数/エンド以下(RPCが判定する)]"
        bigint shooter_number "射手の番号 [NOT NULL] [CHECK: 1〜4]"
        string score_str "点数の文字列表現（例：X, M, 10）"
        bigint score_int "点数の整数表現"
        numeric x "着弾位置の横の座標(cm)。target_face_spotsと同じ座標で、右が正 [NULLABLE: null=着弾位置なし] [numeric(5,2)] [CHECK: xとyは両方NULLか両方非NULL]"
        numeric y "着弾位置の縦の座標(cm)。上が正 [NULLABLE: null=着弾位置なし] [numeric(5,2)]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    round_events {
        uuid event_id PK "クライアント生成UUID。冪等性キー。記録の複製ではサーバー生成"
        uuid round_id "対象ラウンドの論理FK"
        string type "操作種別 [CHECK: CREATED / UPDATED / DISABLED]"
        uuid author_id FK "操作実行ユーザ"
        bigint seq "変更の順 [自動の連番]"
        text_array set_fields "UPDATEDで効いた項目 [DB制約でなくRPCが保つ形。UPDATED: 必須。空でなく、挙げた項目の値が非NULL(weatherとwindを除く) / CREATED・DISABLED: NULL]"
        string name "rounds.nameと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        date date "rounds.dateと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        string format "rounds.formatと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        string bow_type "rounds.bow_typeと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        string category "rounds.categoryと同じ値 [CHECK: NULLかpractice / match] [DB制約でなくRPCが保つ形。CREATED: 必須(区分の導入前の行はNULL) / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        string weather "rounds.weatherと同じ値 [CHECK: NULLかsunny / cloudy / light_rain / rain / snow] [DB制約でなくRPCが保つ形。CREATED: 記録の複製だけが値を持つ(それ以外はNULL) / UPDATED: set_fieldsに含むときの値(NULLは未設定へ戻した値) / DISABLED: NULL]"
        string wind "rounds.windと同じ値 [CHECK: NULLかcalm / weak / medium / strong] [DB制約でなくRPCが保つ形。CREATED: 記録の複製だけが値を持つ(それ以外はNULL) / UPDATED: set_fieldsに含むときの値(NULLは未設定へ戻した値) / DISABLED: NULL]"
        string status "rounds.statusと同じ制約 [DB制約でなくRPCが保つ形。UPDATED: set_fieldsにstatusを含むとき必須 / それ以外: NULL]"
        string mode "rounds.modeと同じ値 [CHECK: NULLかtarget / blank_bale] [DB制約でなくRPCが保つ形。CREATED: 必須 / それ以外: NULL]"
        bigint arrow_count "rounds.arrow_countと同じ範囲 [DB制約でなくRPCが保つ形。CREATED: 近射なら必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        timestamp created_at "サーバー受領時刻 [DEFAULT: clock_timestamp()]"
        timestamp updated_at "最終更新時刻"
    }
    distance_events {
        uuid event_id PK "クライアント生成UUID。冪等性キー。記録の複製ではサーバー生成"
        uuid round_id "対象ラウンドの論理FK"
        uuid distance_id "対象距離の論理FK"
        string type "操作種別 [CHECK: CREATED / UPDATED / DISABLED]"
        uuid author_id FK "操作実行ユーザ"
        bigint seq "変更の順 [自動の連番]"
        text_array set_fields "UPDATEDで効いた項目 [DB制約でなくRPCが保つ形。UPDATED: 必須。空でなく、挙げた項目の値が非NULL(distanceとtotalを除く)。構成の3項目は全て含むか全て含まない。入力方式の切り替えはmodeとtotalを両方含む / CREATED・DISABLED: NULL]"
        string position_key "distances.position_keyと同じ制約 [DB制約でなくRPCが保つ形。CREATED・UPDATED: 必須 / DISABLED: NULL]"
        bigint distance "distances.distanceと同じ制約 [DB制約でなくRPCが保つ形。CREATED: is_marked=trueなら必須・falseならNULL / UPDATED: set_fieldsに含むときの値(NULLは未設定) / DISABLED: NULL]"
        boolean is_marked "distances.is_markedと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        bigint total_ends "distances.total_endsと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        bigint arrows_per_end "distances.arrows_per_endと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        uuid target_face_id "distances.target_face_idと同じ制約 [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        string mode "distances.modeと同じ値 [CHECK: NULLかshots / total] [DB制約でなくRPCが保つ形。CREATED: 必須 / UPDATED: set_fieldsに含むとき必須 / DISABLED: NULL]"
        bigint total "distances.totalと同じ範囲 [DB制約でなくRPCが保つ形。UPDATED: set_fieldsに含むときの値(NULLは未入力) / それ以外: NULL]"
        timestamp created_at "サーバー受領時刻 [DEFAULT: clock_timestamp()]"
        timestamp updated_at "最終更新時刻"
    }
    shot_events {
        uuid event_id PK "クライアント生成UUID。冪等性キー。記録の複製ではサーバー生成"
        uuid round_id FK "対象ラウンド [NOT NULL] [FK: (round_id, distance_id)]"
        uuid distance_id FK "対象距離 [FK: (round_id, distance_id) → distances]"
        string type "操作種別 [CHECK: RECORDED / CLEARED]"
        uuid author_id FK "操作実行ユーザ"
        bigint seq "変更の順 [自動の連番]"
        text_array set_fields "RECORDEDで効いた属性 [DB制約でなくRPCが保つ形。RECORDED: 常にscore、shooter_number、positionの3つ / CLEARED: NULL]"
        bigint end_number "対象のマスのエンド。shots.end_numberと同じ制約。全イベント種別で必須"
        bigint shot_number "対象のマスの番号。shots.shot_numberと同じ制約。全イベント種別で必須"
        bigint shooter_number "射手の番号。全イベント種別で必須。CLEAREDは取り消した矢の射手 [NOT NULL] [CHECK: 1〜4]"
        string score_str "shots.score_strと同じ制約 [DB制約でなくRPCが保つ形。RECORDED: 必須 / CLEARED: NULL]"
        bigint score_int "shots.score_intと同じ制約 [DB制約でなくRPCが保つ形。RECORDED: 必須 / CLEARED: NULL]"
        numeric x "shots.xと同じ制約 [DB制約でなくRPCが保つ形。RECORDED: 記録した着弾位置(NULLは着弾位置なし) / CLEARED: NULL]"
        numeric y "shots.yと同じ制約 [DB制約でなくRPCが保つ形。RECORDED: 記録した着弾位置(NULLは着弾位置なし) / CLEARED: NULL]"
        timestamp created_at "サーバー受領時刻 [DEFAULT: clock_timestamp()]"
        timestamp updated_at "最終更新時刻"
    }
    round_owner_events {
        uuid event_id PK "サーバー生成"
        uuid round_id FK "対象ラウンド [NOT NULL] [FK: rounds、削除は連鎖しない]"
        uuid user_id FK "対象の所有者 [NOT NULL] [FK: users、削除は連鎖しない]"
        uuid author_id FK "操作実行ユーザ [NOT NULL] [FK: users、削除は連鎖しない]"
        bigint seq "変更の順 [自動の連番]"
        string type "操作種別 [CHECK: ADDED / NUMBER_CHANGED / LEFT / ACCOUNT_DELETED]"
        bigint shooter_number "操作の後の射手の番号 [NULLABLE: null=番号なし] [CHECK: 1〜4]"
        timestamp created_at "サーバー受領時刻 [DEFAULT: clock_timestamp()]"
        timestamp updated_at "最終更新時刻"
    }
    target_faces {
        uuid id PK "サロゲートID"
        string placement "スポットの配置(単一・三角三つ目・縦三つ目) [NOT NULL] [CHECK: single / triangle / vertical]"
        bigint size "的の呼称サイズ（cm） [CHECK: > 0]"
        string format "対応する種別 [CHECK: outdoor / indoor / field]"
        string_array bow_type "対応する弓種の配列 [NOT NULL] [CHECK: recurve / compound / barebow、1つ以上]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    target_face_spots {
        uuid id PK "サロゲートID"
        uuid target_face_id FK "所属する的"
        numeric center_x "スポットの中心座標X（cm）"
        numeric center_y "スポットの中心座標Y（cm）"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    target_face_rings {
        uuid id PK "サロゲートID"
        uuid spot_id FK "所属するスポット"
        numeric radius "リングの外側半径（cm）"
        string color "リングの色（HEX）"
        string line_color "境界線の色（HEX） [NULLABLE: null=境界線なし]"
        bigint z_index "target_face全体での重なり順"
        string score_str "点数の文字列表現（例：X, M, 10）"
        bigint score_int "点数の整数表現"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    preset_rounds {
        uuid id PK "サロゲートID"
        uuid owner_id FK "所有する利用者 [NULLABLE: null=公式のプリセット、値あり=個人のプリセット] [利用者の削除は連鎖]"
        string name "プリセット名（例：WA 1440） [CHECK: 50文字以下]"
        string format "種別 [CHECK: outdoor / indoor / field]"
        string bow_type "弓種 [CHECK: recurve / compound / barebow]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
    preset_distances {
        uuid id PK "サロゲートID"
        uuid preset_id FK "所属するプリセット"
        string position_key "プリセット内の並び順を表す可変長キー。表示番号は(position_key, id)順から導出"
        bigint distance "距離（m） [CHECK: > 0, <= 100] [NULLABLE: is_marked=falseの場合]"
        bigint total_ends "総エンド数 [CHECK: > 0, <= 60]"
        bigint arrows_per_end "射数/エンド(1エンドあたりに射つ数) [CHECK: > 0, <= 12]"
        uuid target_face_id FK "使用する的"
        boolean is_marked "距離が判明しているか [true=距離が判明している、false=距離不明] [trueならdistanceは必須]"
        timestamp created_at "作成時刻"
        timestamp updated_at "最終更新時刻"
    }
```

図の列の説明で、`[NULLABLE]`と書いていない列は、NULLにできない。ただし、変更の履歴の表で、操作の種別ごとに必須かNULLかを書いた列を除く。「論理FK」は、DBの外部キー制約を置かずに、ほかの表の行を指す列である。

## データの規則

- ラウンド、距離、矢、所有者の変更は、追記だけを行う変更の履歴に記録する。4つの履歴表の`seq`は、DBが追記時に振る`bigint GENERATED ALWAYS AS IDENTITY`で、履歴の順を表す。通常の追記では`seq`を指定しない。同じ表の同じ対象(ラウンド、距離、マス。所有者の履歴ではラウンド)の中では確定の順と一致するが、異なる対象や表をまたぐ確定の順は表さない。欠番を許し、値の連続性や固定の開始値には依存しない。時刻は`created_at`が表し、履歴の順や最新行の選択には使わない。利用者の操作で変更の履歴を書き換えたり消したりするのは、アカウントの削除だけである。
- `rounds`、`distances`、`shots`の各表は、現在の値を持つ。現在の値は、変更の履歴を、対象(ラウンド、距離、マス)ごとに`seq`の順に当てはめた結果である(書き込みの約束は`rounds/sync`)。
- ラウンドの記録の複製(`rounds/co-ownership`)は、現在の値を新しいラウンドに写し、作成の履歴を書く。ラウンド、距離、矢に表や列を足すときは、複製で写すかを決め、複製の処理に反映する。
- ラウンドと距離を削除するときは、行を消さずに、削除済みの印を付ける(論理削除)。距離の変更の履歴が距離の行を参照し、削除の後に同じ操作が届いても、ラウンドと距離を作り直さないためである。
- 矢は、マスごとに1行だけを持つ。矢を消すと、その行を消す(消したことは矢の変更の履歴に残る)。同じマスに記録すると、行が無ければ作り、あれば上書きする。消した後に、消す前の記録の操作が届いても、矢は戻らない(操作のIDで記録済みと分かるため)。
- マスは、エンドが1からその距離のエンド数まで、マスの番号が1から1エンドの射数までの範囲にある。範囲の外のマスへの記録と、範囲の外に有効な矢が残る構成の変更は、書き込みの関数が効かせない(`rounds/sync`)。
- 矢を持てるのは素点入力の距離だけで、近射のラウンドは距離を持たない。小計は、その距離の構成の上限(エンド数×射数/エンド×的の最高点)以下である。この3つは書き込みの関数が保つ(`rounds/aggregate-input`)。
- 残るラウンドには、所有者が常に1人以上いる(`rounds/co-ownership`)。残るチームには、管理者が常に1人以上いる(`teams/requirements.md`)。この2つは、DBが制約として検査する。
- 射手の番号は、利用者を直接は指さない。同じラウンドにその番号を持つ所有者がいればその所有者の矢を表し、いなければ、番号だけを持つ射手の矢を表す(`rounds/shooters`)。所有者の番号が変わっても、記録済みの矢の番号は変わらない。
- ラウンドの距離とプリセットの距離は、並び順を表す値の順に並べ、その値が同じときはIDの順に並べる。画面に表示する距離の番号は、この順から求める。画面とサーバーの関数は、どちらもこの順に従う。
- 複数の行をロックする関数は、利用者、チーム、ラウンド、距離の順にロックし、同じ種類の行が複数あるときはIDの順にロックする。利用者の行を先にロックするのは、アカウントの削除が取る行(本人に関係するラウンド)を取った後に本人を指す行を追加する関数だけである(ほかの書き込みでは、整合は外部キーとチームの行のロックが守る。`create_round`は新しく作る行を他者がロックできないため、チームの行のロックを要しない)。ただし、所属や所有者を変える操作は、相手の利用者の行を外部キーの検査が取り、このロックは上の順に含まれない。そのため、それらの操作と、相手のアカウントの削除が同時に起きると、互いにロックを待ち合って(デッドロック)、片方が失敗することがある。失敗した操作は、やり直せば成功する。
- 的は、運営者が用意する全員に共通のデータで、ラウンドとプリセットから参照される。

## アカウントの削除

アカウントの削除(`account/delete-account`)では、削除する利用者を参照するデータを、次のどちらかにする。

- 消す: 利用者の所属、その利用者を除くと所有者がいなくなるラウンド(距離、矢、変更の履歴を含む)、個人のプリセット、`users`の行。
- 削除済みの利用者へ置き換える: 残るラウンドの変更の履歴と所有者の履歴の中で、その利用者を指す値。その利用者は残るラウンドの所有者から外し、その利用者の射手の番号も外す。矢と履歴に記録された射手の番号は変えない。

`users`を参照する列を足すときは、その列を消すか置き換えるかを決め、アカウントの削除の処理に加える。
