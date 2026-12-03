# rounds/sharing 設計

## 概要

ラウンドを読める範囲は、そのラウンドの所有者と、所有者の誰かと同じチームのメンバーである(番号を持たない所有者も含む)。
読める範囲はDBのSELECTのRLSが持ち、今の所属と今の所有者から毎回求める。
画面は、点数一覧(`rounds/history`)で、チームを選んだとき、そのチームの選んだ利用者が所有者の完了したラウンドを出し(チーム指定なしは自分のラウンドだけ)、詳細(`rounds/detail`)で読めるラウンドを入力中・完了とも読むだけで出す。ホームと端末の保持のための一括の取得は、自分が所有者のラウンドだけを使い、問い合わせがサーバーの側で絞る。

## 構成とデータの流れ

| ファイル | 責務 |
| :--- | :--- |
| `supabase/migrations/20261129040002_teams.sql` | ラウンドの表のSELECTのポリシー |
| `supabase/migrations/20261203010001_history_teammates.sql` | 読める範囲の関数(`readable_round_ids`、`can_read_round`)を、所有者の基準で作り直す(`CREATE OR REPLACE`。署名と権限は変えない) |
| `apps/web/src/features/rounds/application/round-fetching.ts` | 取得に使ったセッションの利用者を、詳細と保持の問い合わせに渡す |
| `apps/web/src/features/rounds/infrastructure/round-queries.ts` | 保持の問い合わせを、`round_owners`の内部結合の埋め込みと、その`user_id`が渡された利用者であることの条件で絞る。詳細の問い合わせは`round_owners(user_id)`を絞らずに埋め込む |
| `apps/web/src/lib/supabase/contract/database.ts`、`infrastructure/database.ts` | 条件に、埋め込んだ表の列の等値(`referencedTable`)を持つ。並びの`referencedTable`と同じ形 |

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

| 表 | SELECTのポリシー(`select_if_readable`) |
| :--- | :--- |
| `rounds`、`round_owners`、`round_shooters`、`round_events`、`distance_events`、`round_shooter_events` | `can_read_round(ラウンドのID)` |
| `distances` | 見える`rounds`があること |
| `shots`、`shot_events` | `round_id IN (SELECT public.readable_round_ids())` |

- 番号を持たない所有者と同じチームのメンバーも読める。ラウンドの所有者でない利用者と同じチームというだけでは読めない(番号に結び付く利用者は必ず所有者である)。
- 名前は`users`のRLSで、サインインした利用者が誰の名前も読める(`teams/membership`)。
- 書き込みの認可は所有者だけで(`rounds/roles`)、読めるだけの人の書き込みは`PT403`で拒否される。

### 画面での扱い

- 保持(`roundDetails(roundIds, userId)`)の列は`round_owners!inner(user_id), round_shooters(shooter_number, user_id), distances(...)`で、条件に`round_owners.user_id = 利用者のID`を足す。入力中の先頭の問い合わせと、保持のIDの続きの問い合わせの両方に足す。サーバーが所有者のラウンドだけを返すため、件数の上限(`max_rows`)にチームのラウンドは数えられない。保持していたラウンドの所有者でなくなった場合は、返らなかったラウンドとして端末から消える(`rounds/sync`)。
- 詳細(`roundDetail(roundId, userId)`)の列は、`round_owners(user_id)`を内部結合にせず埋め込み、所有者で絞らない。RLSで読めるラウンド(仲間が所有者の入力中・完了のラウンド)が返り、所有者の行も全て読める。所有者でない詳細は、入力中でも完了でも読むだけで表示し、端末に保存しない(`rounds/detail`)。
- 点数一覧と出力の関数は、`history_rounds`が`readable_round_ids()`から読めるラウンドのうち完了したものを対象にする(`rounds/history`)。

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 読める範囲を、所属と所有者の今の状態からRLSで毎回求める | 加入・脱退・所有者の変更をすぐ反映し、読める範囲の写しを保つ仕組みを持たないため | 読む件数が増えて取得が遅くなったとき |
| 読める範囲の基準を所有者にする(射手の番号の割り当てでなく) | 点数一覧と詳細に出す仲間のラウンドの基準を所有者にそろえるため(ユーザーの判断)。記録を代わりに付けた所有者のチームにも見える | 記録を代わりに付けた人のチームに見せたくない要求が出たとき |
| `shots`・`shot_events`は`readable_round_ids()`の集合で、他の表は`can_read_round`で判定する | 矢の行ごとの関数の呼び出しを避けるため(`rounds/history`) | 読み取りの認可の方式を変えるとき |
| 保持の一括の取得で所有者でないラウンドを除くのを、問い合わせの条件でサーバーの側で行う | 取得してから端末で除く形は、チームの入力中のラウンドが件数の上限(`max_rows`)を占め、自分のラウンドが返らず端末から消えるため採らない | 仲間の入力中のラウンドを端末に保持するとき |

## 制約と未対応

- 仲間が所有者の入力中のラウンドは、一覧(ホーム・点数一覧)に出さない。詳細はURLで開けば読むだけで出る。
- 読める範囲の条件を`readable_round_ids`と`can_read_round`の2つの関数に書くため、条件を変えるときは両方を変える。
