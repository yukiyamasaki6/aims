# rounds/sharing 設計

## 概要

ラウンドを読める範囲は、そのラウンドの所有者と、所有者の誰かと同じチームのメンバーである(番号を持たない所有者も含む)。
読める範囲はDBのSELECTのRLSが持ち、今の所属と今の所有者から毎回求める。例外は点数一覧と出力の関数で、所有者の権限で動き、同じ条件を関数の中で確かめる(`rounds/history`、ユーザーの判断)。
画面は、点数一覧(`rounds/history`)で、チームを選んだとき、そのチームの選んだ利用者が所有者の完了したラウンドを出し(チーム指定なしは自分のラウンドだけ)、詳細(`rounds/detail`)で読めるラウンドを入力中・完了とも読むだけで出す。ホームと端末の保持のための一括の取得は、自分が所有者のラウンドだけを使い、サーバーの関数(`owned_rounds`)が絞る。

## 構成とデータの流れ

| ファイル | 責務 |
| :--- | :--- |
| `supabase/migrations/20261129040002_teams.sql` | ラウンドの表のSELECTのポリシー |
| `supabase/migrations/20261203010001_history_teammates.sql` | 読める範囲の関数(`readable_round_ids`、`can_read_round`)を、所有者の基準で作り直す(`CREATE OR REPLACE`。署名と権限は変えない) |
| `supabase/migrations/20261204010001_rounds_read_scope.sql` | 自分が所有者のラウンドのID(`owned_round_ids`)、仲間が所有者のラウンドのID(`private.team_rounds`)、`shots`・`shot_events`のポリシー、一括の取得の関数(`owned_rounds`) |
| `apps/web/src/features/rounds/application/round-fetching.ts` | 取得に使ったセッションの利用者を、詳細と保持の問い合わせに渡す |
| `apps/web/src/features/rounds/infrastructure/round-queries.ts` | 保持の問い合わせを、`owned_rounds(p_ids)`から読む。詳細の問い合わせは`rounds`から読み、所有者(`owners`)を絞らずに埋め込む |
| `apps/web/src/features/rounds/infrastructure/rounds-db-schema.ts` | `owned_rounds`の引数と戻り値の型 |
| `apps/web/src/lib/supabase/contract/database.ts`、`infrastructure/database.ts` | 条件に、埋め込んだ表の列の等値(`referencedTable`)を持つ。並びの`referencedTable`と同じ形。集合を返す関数を、列・条件・並び・再試行を付けてGETで読む問い合わせを持つ |

### 読める範囲の関数

どちらも`SECURITY DEFINER`の`STABLE`な関数で、`postgres`が持ち、実行権限は`PUBLIC`・`anon`から剥奪して`authenticated`へ付与する。

```sql
-- 呼び出し元が読めるラウンドのID。
CREATE FUNCTION public.readable_round_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid()
  union
  select ro.round_id
  from public.team_members my_team
  join public.team_members mate on mate.team_id = my_team.team_id
  join public.round_owners ro on ro.user_id = mate.user_id
  where my_team.user_id = auth.uid();
$$;

-- 呼び出し元が1つのラウンドを読めるか。
CREATE FUNCTION public.can_read_round(target_round_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  ) or exists (
    select 1
    from public.round_owners ro
    join public.team_members owner_team on owner_team.user_id = ro.user_id
    join public.team_members my_team
      on my_team.team_id = owner_team.team_id and my_team.user_id = auth.uid()
    where ro.round_id = target_round_id
  );
$$;
```

索引は`round_owners(user_id)`と`round_owners`の主キー`(round_id, user_id)`、`team_members(user_id)`と`team_members`の主キー`(team_id, user_id)`を使う。

`readable_round_ids()`の2つの条件は、矢のポリシーのために次の2つにも分けて持つ(`20261204010001_rounds_read_scope.sql`)。

```sql
-- 呼び出し元が所有者のラウンドのID。
CREATE FUNCTION public.owned_round_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select ro.round_id from public.round_owners ro where ro.user_id = auth.uid()
$$;

-- 呼び出し元と同じチームのメンバーが所有者のラウンドのID。持ち主postgresの権限で読み、表のRLSを通らない。
CREATE VIEW private.team_rounds WITH (security_barrier) AS
  select ro.round_id
  from public.team_members mine
  join public.team_members mate on mate.team_id = mine.team_id
  join public.round_owners ro on ro.user_id = mate.user_id
  where mine.user_id = auth.uid();
```

- `owned_round_ids`は`postgres`が持ち、EXECUTEは`PUBLIC`・`anon`から取り消して`authenticated`へ与える。
- `private`スキーマはAPIに公開しない(`supabase/config.toml`の`[api] schemas`は`public`だけ)。USAGEとビューのSELECTは`authenticated`だけに与える。ポリシーの中から読むため、呼び出し元にSELECTが要る。返すのは呼び出し元が読めるラウンドのIDだけである。

一括の取得は、自分が所有者のラウンドから引く関数で読む(`20261204010001_rounds_read_scope.sql`)。

```sql
-- 呼び出し元が所有者のラウンド。p_idsがnullなら全て、そうでなければp_idsに含まれるもの。
CREATE FUNCTION public.owned_rounds(p_ids uuid[] DEFAULT NULL) RETURNS SETOF public.rounds
    LANGUAGE sql STABLE SECURITY INVOKER
    AS $$
  select r.* from public.owned_round_ids() o(id) join public.rounds r on r.id = o.id
  where p_ids is null or o.id = any (p_ids)
$$;
```

- `postgres`が持ち、EXECUTEは`PUBLIC`・`anon`から取り消して`authenticated`へ与える。`rounds`以下はRLSを通る。
- `search_path`を固定しない。固定すると関数が問い合わせへ展開されず、PostgRESTの条件(`status`、指定ID)が関数の結果に後からかかり、所有する全ラウンドに`rounds`のRLSの判定が走る(2000ラウンドの利用者の1回目で変更前より遅かった)。展開されると、漏れの無い条件がRLSの判定より先にかかる。呼び出し元の権限で動くため、`search_path`による乗っ取りの影響は呼び出し元の権限を超えない。名前はスキーマで修飾する。

| 表 | SELECTのポリシー(`select_if_readable`) |
| :--- | :--- |
| `rounds`、`round_owners`、`round_events`、`distance_events`、`round_owner_events` | `can_read_round(ラウンドのID)` |
| `distances` | 見える`rounds`があること |
| `shots`、`shot_events` | `round_id IN (SELECT o.id FROM public.owned_round_ids() o(id)) OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = <表>.round_id)` |

- 番号を持たない所有者と同じチームのメンバーも読める。ラウンドの所有者でない利用者と同じチームというだけでは読めない。
- 矢のポリシーの読める行の集合は、`readable_round_ids()`の集合と同じである。自分のラウンドの矢は集合で照合し、それ以外の矢は1行ずつ、そのラウンドの所有者に仲間がいるかを索引で調べる。チーム全体の集合を作らないため、詳細の時間がチームのデータの量で増えない。
- 名前は`users`のRLSで、サインインした利用者が誰の名前も読める(`teams/membership`)。
- 書き込みの認可は所有者だけで(`rounds/roles`)、読めるだけの人の書き込みは`PT403`で拒否される。

### 画面での扱い

- 保持(`roundDetails(roundIds, userId)`)は、`owned_rounds(p_ids)`を列`owners:round_owners(user_id, shooter_number, created_at, users(name)), distances(...)`、`disabled_at is null`、今と同じ並びで、GETで読む(再試行あり)。入力中を含む先頭の問い合わせは`p_ids`を渡さず、条件`status = in_progress`または指定IDで読む(`p_ids`を渡すと、指定外の入力中ラウンドが関数で除かれ、返らなくなるため)。続きの問い合わせは、指定IDを`p_ids`だけで渡し、条件`status <> in_progress`で読む(条件にも指定IDを並べると、URLにIDが2回載り、50件で長さが倍近くになるため)。サーバーが所有者のラウンドだけを返すため、件数の上限(`max_rows`)にチームのラウンドは数えられない。保持していたラウンドの所有者でなくなった場合は、返らなかったラウンドとして端末から消える(`rounds/sync`)。
- 詳細(`roundDetail(roundId, userId)`)の列は、`owners:round_owners(user_id, shooter_number, created_at, users(name))`を内部結合にせず埋め込み、所有者で絞らない。RLSで読めるラウンド(仲間が所有者の入力中・完了のラウンド)が返り、所有者の行も全て読める。所有者でない詳細は、入力中でも完了でも読むだけで表示し、端末に保存しない(`rounds/detail`)。
- 点数一覧と出力の関数は、所有者の権限で動き、選んだ利用者が所有者のラウンドのうち、読める範囲の条件(`can_read_round`と同じ)を満たす完了したものを対象にする(`rounds/history`)。

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 読める範囲を、所属と所有者の今の状態からRLSで毎回求める | 加入・脱退・所有者の変更をすぐ反映し、読める範囲の写しを保つ仕組みを持たないため | 読む件数が増えて取得が遅くなったとき |
| 読める範囲の基準を所有者にする(射手の番号でなく) | 点数一覧と詳細に出す仲間のラウンドの基準を所有者にそろえるため(ユーザーの判断)。記録を代わりに付けた所有者のチームにも見える | 記録を代わりに付けた人のチームに見せたくない要求が出たとき |
| `shots`・`shot_events`は、自分のラウンドを`owned_round_ids()`の集合で、それ以外を`private.team_rounds`で1行ずつ判定する。他の表は`can_read_round`で判定する | 読める全ラウンドの集合(`readable_round_ids()`)は、詳細でもチーム全体の分を集め、チームのデータの量で時間が増えた。仲間の矢を`can_read_round`で判定する形は、矢1本ごとの関数の呼び出しが重く、2人のチームで仲間の詳細が変更前より遅かった。ビューは展開され、索引で引くため安い | 仲間の矢をまとめて読む取得をRLSの下で行うとき |
| 一括の取得は、自分が所有者のラウンドから引く関数(`owned_rounds`)を読む | `rounds`を所有者の条件で読む形は、状態の索引が無く、DB全体の入力中のラウンドにRLSの判定がかかり、仲間の入力中のラウンドは矢まで読んでから捨てていた。DB全体の入力中が約4.9万件(同じチームの他人1.1万件)で8秒の制限を超えた | 端末に保持するラウンドの範囲を変えるとき |
| 保持の一括の取得で所有者でないラウンドを除くのを、サーバーの側で行う | 取得してから端末で除く形は、チームの入力中のラウンドが件数の上限(`max_rows`)を占め、自分のラウンドが返らず端末から消えるため採らない | 仲間の入力中のラウンドを端末に保持するとき |

## 制約と未対応

- 仲間が所有者の入力中のラウンドは、一覧(ホーム・点数一覧)に出さない。詳細はURLで開けば読むだけで出る。
- 読める範囲の条件を、`readable_round_ids`、`can_read_round`、`owned_round_ids`と`private.team_rounds`、点数一覧と出力の関数の中の判定(`history_rounds`、`rounds_list`・`distances_list`の続きの起点、出力の項目)に書く。条件を変えるときは全てを変える。読める行の一致はDBテスト(`rls_matrix.sql`、`history_read_visibility.sql`)で確かめる。
- 矢を条件なしでAPIから読む取得(アプリは行わない)は、仲間の矢を1行ずつ判定するため、チームの矢が多いと8秒の制限にかかりうる(推論。測っていない)。
