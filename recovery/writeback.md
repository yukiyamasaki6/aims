# 書き戻しの規則

破損範囲の修復に使う書き戻しの規則と、矢のマスの書き戻しSQLの例を置く。
手順の段階は[README.md](README.md#破損データの書き戻し)にある。ここは、その段階でSQLを作る時に使う。

ローカルの一時DBへ復元した、破損前と確認できるバックアップ（以下「修復の元」）を使い、書き戻し先（旧本番または新しいプロジェクトの土台）で、壊れた変更を元に戻す。
汎用の仕組みはなく、事案ごとのSQLを次の規則で作り、1つのトランザクションで実行する。

1. 破損範囲の中で、[範囲と時点を絞る](README.md#範囲と時点を絞る)の判断で、壊れた変更を受けた行を「修復する行」とし、表ごとの主キーの集合で書き出す。修復する行ごとに、書き戻しの後の値(以下「戻す値」)を決める。
   - 壊れた変更が値を変えた行は、変えた列を壊れる前の値(修復の元か変更履歴の値)にし、ほかの列は書き戻し先の値のままにする。
   - 壊れた変更が消した行は、修復の元の値にする。
   - 壊れた変更が作った行は、戻す値を持たない。
   - 変更履歴の表(`round_events`、`distance_events`、`shot_events`、`round_owner_events`)の行も、ほかの表の行と同じく、修復する行と戻す値を決める。
   - 修復の元と書き戻し先のmigrationの版が違う場合は、先に版をそろえる([README](README.md#2-破損範囲の修復)の2)。
   - 範囲の中でも、壊れていない行と、以降の正常な変更だけを受けた行は、修復する行に入れない。
   - 分けにくい行が多く行ごとに分けられないときは、範囲の行をまとめて修復する行にし、戻す値を修復の元の値にしてよい(失われる内容を記録して告知する)。
2. 修復する行のうち、戻す値があり書き戻し先にある行は変更、戻す値があり書き戻し先にない行は追加、戻す値がない行は削除とする。修復する行は、業務の値が同じでも変更として書く。修復する行の外は書かない。
3. 外部キー、一意の制約、所有者と管理者の検査を満たす順に書く。例として、消すのは子から親へ(矢、距離、所有、ラウンドの順など)、入れるのは親から子へ行い、所有者の行は外す前に入れる。所有者の射手の番号を別の所有者へ移すときのように一意の値を移すときは、先に外してから付ける。
4. ラウンド、距離、矢(マス)は`revision`と変更履歴を、所有者の行(射手の番号を含む)は所有者の変更履歴を、次のとおりにする。変更履歴の`author_id`は匿名化先の利用者にし、`set_fields`がある表では変えた項目を入れる。その他の表(利用者の名前、プリセット、チーム、変更履歴の表の修復する行など)は、値の追加、変更、削除だけを行う。
   - `revision`: 追加、変更、論理削除のすべてで、書き戻し先と修復の元にあるその対象の行と変更履歴の`revision`の最大より1大きい値にし、行と、足す変更履歴の1行の両方に付ける。変更履歴が失われて`revision`が戻っていても、一意の制約を満たし、後の変更のRPCが次の値で書ける。
   - 変更: 行を戻す値にし、変更履歴に1行足す。
   - 追加: 行を戻す値で入れ、追加を表す変更履歴を1行足す。
   - 削除: アカウント削除ログの適用で修復の元から消えたラウンドは、距離、矢、所有者の行、すべての変更履歴とともに消す。その他の戻す値のない行は、次のとおりにする。
     - ラウンド、距離、矢: 論理削除にして`revision`を進め、変更履歴を足す。
     - 論理削除して残すラウンドの所有者の行: 書き換えない(所有者のいないラウンドは残せない)。
     - その他の行(上を除く所有者の行を含む): 消す。
   - 所有者の行: 追加、変更、削除のたびに、所有者の変更履歴(`round_owner_events`)に1行足す。`user_id`は対象の利用者にする。`type`と`shooter_number`は、追加が`ADDED`と追加した番号、番号の変更が`NUMBER_CHANGED`と変えた後の番号、削除が`LEFT`と空である。`revision`はない。操作者が匿名化先の利用者であることで、利用者の操作と見分けられ、書き戻しで足した所有者の追加は利用者が取り消せない。
5. 修復する行が表の全体に及ぶ場合も結果は4のとおりで、行ごとではなく表の集合の操作で書いてよい。行をすべて消して入れ直す書き方は取らない(変更履歴の外部キー、所有者の検査、4の論理削除の扱いに反する)。
6. コミットの前に、次をすべて確かめる。修復する行は、修復の元そのものではなく、4が作る状態と比べる。書き戻しが作る行と値(4で足す変更履歴の行、ラウンド、距離、矢の`revision`、`updated_at`)は、書き込みの時に決まるため戻す値と比べず、足す行は修復する行の外の照合からも外す。代わりに、`revision`と変更履歴の最大の一致で確かめる。
   - 修復する行の外(範囲の中の書かない行と、4で書き換えない行を含む)のすべての表の行数と内容が、書き戻しの前と同じ。
   - 修復する行のうち戻す値のある行は、値が戻す値と同じ(書き戻しが作る値であるラウンド、距離、矢の`revision`と、`updated_at`を除く)。
   - 修復する行のうち戻す値のない行は、次の状態である。ラウンド、距離、矢は、論理削除の印がある。その他の表は、行がない(論理削除して残すラウンドの所有者の行は、上の書き換えない行として照合する)。
   - ラウンド、距離、矢の行の`revision`が、その対象の変更履歴の`revision`の最大と同じ(`check-writeback.sql`)。
   - 所有者のいないラウンドと管理者のいないチームがない(`check-writeback.sql`)。

   上の3項目は事案ごとのSQLで確かめる(下の例の4)。`check-writeback.sql`の2項目は、同じトランザクションの中で確定の前に読む([確認のスクリプト](README.md#確認のスクリプト))。成り立たなければ、トランザクションはコミットできない。
7. 外部キーの連鎖、所有者の検査、一意の制約で範囲の外の行を変える必要が出たら、コミットせずに止め、範囲を広げるかを判断して[障害対応記録](templates/incident-record.md)に残す。

壊れた期間の変更を取り消し、その後の変更を残したい場合は、ラウンド、距離、矢、所有者(射手の番号を含む)に限り、変更履歴(変えた項目と変えた後の値。所有者は種類と番号)から、壊れる前の値に期間の後の変更を項目ごとに重ねた値を手で作り、戻す値にしてよい。
ほかの表は、時刻の列が最後の更新しか持たないため、行ごとに書き戻し先のままにするか戻す値にするかを選ぶ(分けにくい行)。

## 例: 矢のマスの書き戻しSQL

壊れた期間に誤って変わった矢のマスの点数を、壊れる前の値に戻す例を示す。
修復する行が修復の元と書き戻し先の両方にある場合の例である。
修復の元にない行は例では書き込まないため、事案のSQLで規則4の削除(矢のマスは論理削除)を行う。
論理削除の印がないまま残ると、コミットしない。
最新のクローンのルートで実行する。
事案に合わせて書き替えるのは、修復する行の条件、SQLの1(修復する行、戻す値、アカウント削除ログの適用で修復の元から消えたラウンド)と、3の書き込みである。
2と4は、修復する行の表を1の`range_tables`に並べれば、そのまま使う。
この例の壊れた変更(点数を直接変えた誤り)は変更履歴を書いていないため、変更履歴の行は修復する行に入れない。
壊れた変更が変更履歴にも及ぶ事案では、ほかの表と同じく、その行を`range_tables`に並べる。
書き戻しで足す変更履歴は`created_at`を書かない。確かめは、書き込みのトランザクションの始まり以後に作られた行を、書き戻しが足した行とみなす。

```sh
# 修復する行: 壊れた期間の前に作られ、最後の更新が壊れた期間の中にある矢のマス。
cond="round_id = '<ラウンドID>' and created_at < '<壊れ始めた時刻>' and updated_at >= '<壊れ始めた時刻>' and updated_at <= '<壊れた期間の終わり>'"
keys="select distance_id, end_number, shot_number from public.shots where $cond"
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -c "\copy ($keys) to 'range.csv' csv" &&
psql "$LOCAL_URL" -X -v ON_ERROR_STOP=1 <<'SQL' &&
create temp table range_shots (distance_id uuid, end_number bigint, shot_number bigint);
\copy range_shots from 'range.csv' csv
\copy (select s.distance_id, s.end_number, s.shot_number, s.score_str, s.score_int, s.revision from public.shots s join range_shots k using (distance_id, end_number, shot_number)) to 'source-scores.csv' csv
\copy (select e.* from public.shot_events e join range_shots k using (distance_id, end_number, shot_number)) to 'source-events.csv' csv
SQL
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -f writeback.sql
```

`LOCAL_URL`はローカルの一時DB、`TARGET_URL`は書き戻し先の接続文字列で、`writeback.sql`は次の内容にする。

```sql
\set ON_ERROR_STOP on
-- 確かめの前後を同じ時点のデータで比べる。
begin isolation level repeatable read;

-- 1. 修復する行と戻す値(事案に合わせる)
-- 修復する行(壊れた矢のマスの主キー)を読み込む。
create temporary table range_shots (distance_id uuid, end_number bigint, shot_number bigint) on commit drop;
\copy range_shots from 'range.csv' csv
-- 戻す値は、書き戻し先の行の点数の列だけを、修復の元の値にしたものにする。
-- revisionの列も修復の元の行の値にする(3で新しいrevisionを決めるのに使う)。
create temporary table source_scores on commit drop as
  select distance_id, end_number, shot_number, score_str, score_int, revision from public.shots with no data;
\copy source_scores from 'source-scores.csv' csv
create temporary table source_shots (like public.shots) on commit drop;
insert into source_shots
  select t.* from public.shots t
  where (t.distance_id, t.end_number, t.shot_number) in (select distance_id, end_number, shot_number from source_scores);
update source_shots s set score_str = c.score_str, score_int = c.score_int, revision = c.revision
from source_scores c
where (s.distance_id, s.end_number, s.shot_number) = (c.distance_id, c.end_number, c.shot_number);
create temporary table source_shot_events (like public.shot_events) on commit drop;
\copy source_shot_events from 'source-events.csv' csv
-- 修復する行が属するラウンド(check-writeback.sqlが読む)。
create temporary table writeback_rounds (round_id uuid primary key) on commit drop;
insert into writeback_rounds
  select distinct r.round_id from public.shots r
  where (r.distance_id, r.end_number, r.shot_number) in (select * from pg_temp.range_shots);
-- 表ごとに、修復する行を見分ける条件(行の別名はr)と、戻す値の行を入れた一時表を並べる。
create temporary table range_tables (table_name text, condition text, source_name text) on commit drop;
insert into range_tables values
  ('public.shots', '(r.distance_id, r.end_number, r.shot_number) in (select * from pg_temp.range_shots)', 'source_shots');

-- アカウント削除ログの適用で修復の元から消え、行を消すラウンドのID。無ければ空のままにする。
create temporary table removed_rounds (id uuid) on commit drop;

-- 2. 書き込みの前の控え(このまま使う)
-- 表の主キーの列を、前にprefixを付けて並べる。
create function pg_temp.key_columns(target text, prefix text) returns text
language sql as $$
  select string_agg(format('%s%I', prefix, a.attname), ', ' order by k.position)
  from pg_catalog.pg_index i
  cross join lateral unnest(i.indkey) with ordinality as k (number, position)
  join pg_catalog.pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.number
  where i.indrelid = target::regclass and i.indisprimary
$$;
-- 修復する行のうち戻す値がなく、書き戻しの後も行が残るもの(ラウンド、距離、矢)。
create temporary table rows_to_keep (table_name text, row_key jsonb) on commit drop;
do $$
declare
  kept record;
begin
  for kept in
    select * from pg_temp.range_tables
    where table_name in ('public.rounds', 'public.distances', 'public.shots')
  loop
    execute format(
      'insert into pg_temp.rows_to_keep select %1$L, jsonb_build_array(%2$s) from %1$s r where (%3$s) and (%2$s) not in (select %4$s from pg_temp.%5$I) and r.%6$I not in (select id from pg_temp.removed_rounds)',
      kept.table_name, pg_temp.key_columns(kept.table_name, 'r.'), kept.condition,
      pg_temp.key_columns(kept.table_name, ''), kept.source_name,
      case kept.table_name when 'public.rounds' then 'id' else 'round_id' end);
  end loop;
end;
$$;
-- 書き戻しが足す変更履歴の行(このトランザクションの始まり以後に作られた行)を見分ける条件。変更履歴でない表では、どの行も当たらない。
create function pg_temp.added_by_writeback(target text) returns text
language sql as $$
  select case
    when target in ('public.round_events', 'public.distance_events', 'public.shot_events', 'public.round_owner_events')
      then 'r.created_at >= transaction_timestamp()'
    else 'false'
  end
$$;
-- 修復する行の外と、規則4で書き換えない行(論理削除して残すラウンドの所有者の行)の、全ての表の行数と指紋。書き戻しが足す変更履歴の行は含めない。
create function pg_temp.outside_range() returns table (name text, row_count bigint, fingerprint text)
language plpgsql as $$
declare
  t record;
begin
  for t in
    select format('%I.%I', schemaname, tablename) as full_name from pg_catalog.pg_tables
    where schemaname in ('public', 'auth') and (schemaname, tablename) <> ('auth', 'schema_migrations')
  loop
    return query execute format(
      'select %L::text, count(*), md5(coalesce(string_agg(to_jsonb(r)::text, %L order by to_jsonb(r)::text), %L)) from %s r where not (%s) and not (%s)',
      t.full_name, ',', '', t.full_name,
      coalesce((select c.condition from pg_temp.range_tables c where c.table_name = t.full_name), 'false'),
      pg_temp.added_by_writeback(t.full_name));
  end loop;
  return query
    select 'kept:public.round_owners', count(*), md5(coalesce(string_agg(to_jsonb(o)::text, ',' order by to_jsonb(o)::text), ''))
    from public.round_owners o
    where o.round_id in (select (k.row_key ->> 0)::uuid from pg_temp.rows_to_keep k where k.table_name = 'public.rounds');
end;
$$;
create temporary table outside_before on commit drop as select * from pg_temp.outside_range();

-- 3. 書き込み(事案に合わせる)
-- 変更: 戻す値にし、revisionを書き戻し先と修復の元の行と履歴の最大+1にし、変更履歴を足す。操作者は匿名化先の利用者にする。
with changed as (
  update public.shots t
  set score_str = s.score_str, score_int = s.score_int, shooter_number = s.shooter_number,
    disabled_at = s.disabled_at,
    revision = 1 + greatest(t.revision, s.revision,
      (select coalesce(max(e.revision), 0) from public.shot_events e
        where (e.distance_id, e.end_number, e.shot_number) = (t.distance_id, t.end_number, t.shot_number)),
      (select coalesce(max(e.revision), 0) from source_shot_events e
        where (e.distance_id, e.end_number, e.shot_number) = (t.distance_id, t.end_number, t.shot_number)))
  from source_shots s
  where (t.distance_id, t.end_number, t.shot_number) = (s.distance_id, s.end_number, s.shot_number)
  returning t.*
)
insert into public.shot_events (
  event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision,
  shooter_number, score_str, score_int, set_fields
)
select gen_random_uuid(), c.round_id, c.distance_id, c.end_number, c.shot_number,
  case when c.disabled_at is null then 'RECORDED' else 'CLEARED' end,
  '00000000-0000-4000-8000-000000000001', c.revision, c.shooter_number,
  case when c.disabled_at is null then c.score_str end,
  case when c.disabled_at is null then c.score_int end,
  case when c.disabled_at is null then array['score', 'shooter_number'] end
from changed c;

-- 4. 確定の前の確かめ(このまま使う)
-- 1つでも成り立たなければ、確定しない。revisionと所有者の2項目は、下のcheck-writeback.sqlが確かめる。
do $$
declare
  checked record;
  row_key text;
  source_key text;
  created_values text[];
  allowed text;
  violated boolean;
begin
  if exists (select * from pg_temp.outside_range() except select * from pg_temp.outside_before) then
    raise exception '修復する行の外が変わりました';
  end if;
  for checked in select distinct table_name from pg_temp.rows_to_keep loop
    execute format(
      'select exists (select row_key from pg_temp.rows_to_keep where table_name = %1$L except select jsonb_build_array(%2$s) from %1$s r)',
      checked.table_name, pg_temp.key_columns(checked.table_name, 'r.')) into violated;
    if violated then
      raise exception '%: 残すはずの行がありません', checked.table_name;
    end if;
  end loop;
  for checked in select * from pg_temp.range_tables loop
    row_key := pg_temp.key_columns(checked.table_name, 'r.');
    source_key := pg_temp.key_columns(checked.table_name, '');
    -- 書き戻しが作る値は比べない。変更履歴のrevisionは書き戻しが作らないため、比べる。
    created_values := case
      when checked.table_name in ('public.rounds', 'public.distances', 'public.shots') then array['revision', 'updated_at']
      else array['updated_at']
    end;
    execute format(
      'select exists (select to_jsonb(s) - %1$L::text[] from pg_temp.%2$I s except select to_jsonb(r) - %1$L::text[] from %3$s r)',
      created_values, checked.source_name, checked.table_name) into violated;
    if violated then
      raise exception '%: 戻す値と値が一致しません', checked.table_name;
    end if;
    -- 戻す値のない行が残ってよい状態。
    allowed := case
      when checked.table_name in ('public.rounds', 'public.distances', 'public.shots') then 'r.disabled_at is not null'
      when checked.table_name = 'public.round_owners' then 'r.round_id in (select (k.row_key ->> 0)::uuid from pg_temp.rows_to_keep k where k.table_name = ''public.rounds'')'
      else pg_temp.added_by_writeback(checked.table_name)
    end;
    execute format('select exists (select 1 from %s r where (%s) and (%s) not in (select %s from pg_temp.%I) and not (%s))',
      checked.table_name, checked.condition, row_key, source_key, checked.source_name, allowed) into violated;
    if violated then
      raise exception '%: 戻す値のない行が、規則の状態になっていません', checked.table_name;
    end if;
  end loop;
end;
$$;

-- revisionと変更履歴の最大の一致、所有者のいないラウンドと管理者のいないチームがないこと(読むだけ。成り立たなければ例外で終わる)。
\i recovery/scripts/check-writeback.sql
commit;
```
