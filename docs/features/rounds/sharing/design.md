# rounds/sharing 設計

## 概要

ラウンドを読める範囲は、そのラウンドの所有者と、番号に割り当てられた利用者と同じチームのメンバーである。
読める範囲はDBのSELECTのRLSが持ち、今の所属と今の番号の割り当てから毎回求める。
今の画面は、自分が所有者であるラウンドだけを使う。ラウンドの取得の問い合わせが、サーバーの側で所有者のラウンドに絞る。

## 構成とデータの流れ

| ファイル | 責務 |
| :--- | :--- |
| `supabase/migrations/20261129040002_teams.sql` | 読める範囲の関数と、ラウンドの表のSELECTのポリシー |
| `apps/web/src/features/rounds/application/round-fetching.ts` | 取得に使ったセッションの利用者を、詳細と保持の問い合わせに渡す |
| `apps/web/src/features/rounds/infrastructure/round-queries.ts` | 詳細と保持の問い合わせを、`round_owners`の内部結合の埋め込みと、その`user_id`が渡された利用者であることの条件で絞る |
| `apps/web/src/lib/supabase/contract/database.ts`、`infrastructure/database.ts` | 条件に、埋め込んだ表の列の等値(`referencedTable`)を持つ。並びの`referencedTable`と同じ形 |

### 読める範囲の関数

いずれも`SECURITY DEFINER`の`STABLE`な関数で、`postgres`が持ち、実行権限は`PUBLIC`・`anon`から剥奪して`authenticated`へ付与する。

```sql
-- 呼び出し元が読めるラウンドのID。
CREATE FUNCTION public.readable_round_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid()
  union
  select rs.round_id
  from public.round_shooters rs
  join public.team_members shooter_team on shooter_team.user_id = rs.user_id
  join public.team_members my_team
    on my_team.team_id = shooter_team.team_id and my_team.user_id = auth.uid();
$$;
```

`can_read_round(target_round_id uuid) returns boolean`は、同じ条件を1つのラウンドについて判定する。

```sql
-- 呼び出し元が所有者であるラウンドのID。履歴の取得が対象を引くために使う(`rounds/history`)。認可ではない。
CREATE FUNCTION public.owned_round_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid();
$$;
```

`owned_round_ids`は`readable_round_ids`の所有者の分と同じ条件である。
索引は`round_owners(user_id)`、`round_shooters(user_id)`、`team_members(user_id)`と`team_members`の主キーを使う。

| 表 | SELECTのポリシー(`select_if_readable`) |
| :--- | :--- |
| `rounds`、`round_owners`、`round_shooters`、`round_events`、`distance_events`、`round_shooter_events` | `can_read_round(ラウンドのID)` |
| `distances` | 見える`rounds`があること |
| `shots`、`shot_events` | `round_id IN (SELECT public.readable_round_ids())` |

- 番号を持たない所有者と同じチームというだけでは読めない(`round_shooters.user_id`だけを見る)。
- 名前は`users`のRLSで、サインインした利用者が誰の名前も読める(`teams/membership`)。
- 書き込みの認可は所有者だけで(`rounds/roles`)、読めるだけの人の書き込みは`PT403`で拒否される。

### 今の画面での扱い

- `RoundQueries`の`roundDetail(roundId, userId)`と`roundDetails(roundIds, userId)`は、利用者のIDを受ける。手続きは`content.fetchContent`が渡すセッションの`userId`を渡す。
- 問い合わせの列は`round_owners!inner(user_id), round_shooters(shooter_number, user_id), distances(...)`で、条件に`round_owners.user_id = 利用者のID`を足す。入力中の先頭の問い合わせと、保持のIDの続きの問い合わせの両方に足す。埋め込みの`round_owners`は絞りのためだけに使い、所有者の一覧には使わない。
- サーバーが所有者のラウンドだけを返すため、件数の上限(`max_rows`)にチームのラウンドは数えられない。
- 詳細は、所有者でないラウンドが返らず`not-found`になり、画面は「ラウンドが見つかりません。」を表示し、端末の一覧に加えない(`rounds/detail`)。保持していたラウンドの所有者でなくなった場合は、返らなかったラウンドとして端末から消える(`rounds/sync`)。
- 点数一覧の`history_rounds`は、呼び出し元の`round_owners`の行から引くため、所有者のラウンドだけを返す(`rounds/history`)。

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 読める範囲を、所属と割り当ての今の状態からRLSで毎回求める | 加入・脱退・割り当ての変更をすぐ反映し、読める範囲の写しを保つ仕組みを持たないため | 読む件数が増えて取得が遅くなったとき |
| `shots`・`shot_events`は`readable_round_ids()`の集合で、他の表は`can_read_round`で判定する | 矢の行ごとの関数の呼び出しを避けるため(`rounds/history`) | 読み取りの認可の方式を変えるとき |
| 今の画面で所有者でないラウンドを除くのを、問い合わせの条件でサーバーの側で行う | 読める範囲はRLSで広げ、画面に出す範囲だけを絞るため。取得してから端末で除く形は、チームの入力中のラウンドが件数の上限(`max_rows`)を占め、自分のラウンドが返らず端末から消えるため採らない | チームのラウンドを画面に出すとき |

## 制約と未対応

- チームのラウンドの一覧・絞り込み・読めるだけのラウンドの表示は無い。
- 読める範囲の条件を`readable_round_ids`と`can_read_round`の2つの関数に書くため、条件を変えるときは両方を変える。所有者の条件は`owned_round_ids`にも書くため、所有者の定義を変えるときは3つを確かめる。
