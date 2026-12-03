-- 点数一覧のCSV出力の読取の関数rounds_exportとdistances_exportの振る舞いを確認する。
--   - 定義（持ち主の権限、読取専用）
--   - 初回の全IDと項目。一覧の関数（rounds_list、distances_list）との対象と順の一致
--   - 続きの項目、対象（読める完了した有効な記録だけ。自分と仲間が所有者の記録）、返す内容
-- 関数の実行権限（anon、authenticated、PUBLIC）はrls_matrix.sqlで固定している。

begin;

select plan(29);

create temp table re_id (alias text primary key, id uuid not null);
insert into re_id (alias, id)
select alias, ('e0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
from unnest(array[
  'S', 'O',
  'A', 'B', 'C', 'DD', 'E', 'F', 'G', 'H', 'I', 'J',
  'K', 'P', 'Q', 'R',
  'Y', 'Z', 'W', 'T', 'U', 'N'
]) with ordinality as a(alias, n);

grant select on re_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from re_id where alias = p_alias $$;

-- 公式の的: アウトドア122cmと80cm、インドア60cm、フィールド80cm。
create function pg_temp.face(p_name text) returns uuid
language sql immutable
as $$
  select case p_name
    when '122' then 'a1000000-0000-0000-0000-000000000001'
    when '80' then 'a1000000-0000-0000-0000-000000000002'
    when 'indoor' then 'a1000000-0000-0000-0000-000000000004'
    when 'field' then 'a1000000-0000-0000-0000-000000000010'
  end::uuid
$$;

-- 利用者p_ownerが所有者で射手1のラウンドを作る。屋外は各距離12エンド×3射か6エンド×6射、インドアは10エンド×3射で、全距離で同じ形にする。
-- p_distancesは距離の行の配列で、項目はk=position_key、d=距離（nullは未定）、f=的の呼び名、m=Markedか（省略時は真）、
-- x=無効にした行か、t=先頭のマスから順に置く10点の矢の本数（素点は屋外がX、Xのない的のインドアが10。フィールドには置かない）。行は配列の順に挿入する。
create function pg_temp.mk(
  p_alias text, p_owner text, p_date date, p_created timestamptz, p_format text, p_bow_type text,
  p_distances jsonb, p_status text default 'completed', p_disabled boolean default false
) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_ends int := case p_format when 'indoor' then 10 when 'field' then 12 else 6 end;
  v_arrows int := case p_format when 'outdoor' then 6 else 3 end;
  v_row jsonb;
  v_distance uuid;
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status, disabled_at)
  values (v_round, p_alias, p_date, p_created, p_format, p_bow_type, p_status, case when p_disabled then p_created end);
  insert into public.round_owners (round_id, user_id) values (v_round, pg_temp.id(p_owner));
  insert into public.round_shooters (round_id, shooter_number, user_id) values (v_round, 1, pg_temp.id(p_owner));
  for v_row in select e.v from jsonb_array_elements(p_distances) with ordinality as e(v, n) order by e.n loop
    insert into public.distances (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at)
    values (v_round, v_row ->> 'k', (v_row ->> 'd')::int, v_ends, v_arrows, pg_temp.face(v_row ->> 'f'),
      coalesce((v_row ->> 'm')::boolean, true), case when (v_row ->> 'x')::boolean then p_created end)
    returning id into v_distance;
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    select v_round, v_distance, (i - 1) / v_arrows + 1, (i - 1) % v_arrows + 1, 1,
      case p_format when 'indoor' then '10' else 'X' end, 10
    from generate_series(1, coalesce((v_row ->> 't')::int, 0)) as i
    where p_format <> 'field';
  end loop;
end;
$$;

-- ラウンドの距離のID。位置のキーと距離で選ぶ。
create function pg_temp.did(p_alias text, p_key text) returns uuid
language sql stable
as $$ select id from public.distances where round_id = pg_temp.id(p_alias) and position_key = p_key order by id limit 1 $$;

-- 出力の関数の呼び出し。条件を省くと指定なしにする。
create function pg_temp.rx(
  p_ids uuid[], p_limit int default 500, p_date text default 'desc', p_score text default null,
  p_format text default null, p_bow text default null, p_owner_ids uuid[] default null
) returns jsonb
language sql stable
as $$ select public.rounds_export(p_date, p_score, p_format, p_bow, p_ids, p_limit, p_owner_ids => p_owner_ids) $$;

create function pg_temp.dx(
  p_ids uuid[], p_limit int default 2000, p_date text default 'desc', p_score text default null,
  p_format text default null, p_bow text default null, p_owner_ids uuid[] default null
) returns jsonb
language sql stable
as $$ select public.distances_export(p_date, p_score, p_format, p_bow, p_ids, p_limit, p_owner_ids => p_owner_ids) $$;

-- 応答のIDの並び。
create function pg_temp.ids(p_result jsonb) returns uuid[]
language sql immutable
as $$ select coalesce(array_agg(e.v::uuid order by e.n), '{}') from jsonb_array_elements_text(p_result -> 'ids') with ordinality as e(v, n) $$;

-- ラウンド単位の項目の、ラウンドのIDの並び。
create function pg_temp.item_rounds(p_result jsonb) returns uuid[]
language sql immutable
as $$ select coalesce(array_agg((e.v ->> 0)::uuid order by e.n), '{}') from jsonb_array_elements(p_result -> 'items') with ordinality as e(v, n) $$;

-- 距離単位の項目の、「ラウンドのID#距離の番号」の並び。
create function pg_temp.item_keys(p_result jsonb) returns text[]
language sql immutable
as $$
  select coalesce(array_agg((e.v ->> 0) || '#' || (e.v -> 5 -> 0 ->> 0) order by e.n), '{}')
  from jsonb_array_elements(p_result -> 'items') with ordinality as e(v, n)
$$;

-- 距離のIDの並びに対応する、「ラウンドのID#有効な距離の中の番号」の並び。表を読む権限のある接続ロールで呼ぶ。
create function pg_temp.keys_of(p_ids uuid[]) returns text[]
language sql stable
as $$
  with numbered as (
    select id, round_id::text || '#' || row_number() over (partition by round_id order by position_key, id) as key
    from public.distances where disabled_at is null
  )
  select coalesce(array_agg(n.key order by i.n), '{}')
  from unnest(p_ids) with ordinality as i(id, n)
  join numbered n on n.id = i.id
$$;

-- 項目の矢を、返した順に「ラウンドの名前#距離の番号 エンド-マス 射手の番号 射手の名前」で表す。名前がnullのときは(null)にする。
create function pg_temp.arrow_shooters(p_result jsonb) returns text[]
language sql immutable
as $$
  select coalesce(array_agg(
    format('%s#%s %s-%s %s %s', i.v ->> 1, d.v ->> 0, a.v ->> 0, a.v ->> 1, a.v ->> 4, coalesce(a.v ->> 5, '(null)'))
    order by i.n, d.n, a.n), '{}')
  from jsonb_array_elements(p_result -> 'items') with ordinality as i(v, n)
  cross join lateral jsonb_array_elements(i.v -> 5) with ordinality as d(v, n)
  cross join lateral jsonb_array_elements(d.v -> 6) with ordinality as a(v, n)
$$;

-- 利用者はS（呼び出し元）、O（Sと同じチーム）、U（別の利用者）、N（名前を決めていない利用者）。
insert into auth.users (id) select id from re_id where alias in ('S', 'O', 'U', 'N');
update public.users set name = 'Saki' where id = pg_temp.id('S');
update public.users set name = 'Oka' where id = pg_temp.id('O');
update public.users set name = 'Ueda' where id = pg_temp.id('U');

-- ============================================================
-- Fixture: 一覧との照合（Sの完了のラウンド）
-- ============================================================
-- 日付と合計点が同じ組（B、C、DD、E）を含み、CとDDは作成時刻まで同じでIDだけが違う（値そのものが同順位の並びの検証対象）。
-- Hは無効な先頭の距離、Iは照合順序Cと言語の照合順序で順が変わる位置のキー（'B'と'a'）、Jは距離なし、GはUnmarkedの距離を持つ。
-- 得点の範囲の境界は、合計150点のIと300点のB・C・DD・E・H、距離の小計150点のB・C・DDと300点のEである。
select pg_temp.mk('A', 'S', '2026-09-10', '2026-09-10 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122","t":30},{"k":"2","d":50,"f":"80","t":24}]');
select pg_temp.mk('B', 'S', '2026-09-12', '2026-09-12 09:00+00', 'outdoor', 'compound',
  '[{"k":"1","d":50,"f":"80","t":15},{"k":"2","d":30,"f":"80","t":15}]');
select pg_temp.mk('C', 'S', '2026-09-12', '2026-09-12 10:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":50,"f":"80","t":15},{"k":"2","d":30,"f":"80","t":15}]');
select pg_temp.mk('DD', 'S', '2026-09-12', '2026-09-12 10:00+00', 'outdoor', 'barebow',
  '[{"k":"1","d":70,"f":"122","t":15},{"k":"2","d":50,"f":"80","t":15}]');
select pg_temp.mk('E', 'S', '2026-09-13', '2026-09-13 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122","t":30}]');
select pg_temp.mk('F', 'S', '2026-09-11', '2026-09-11 09:00+00', 'indoor', 'recurve',
  '[{"k":"1","d":18,"f":"indoor","t":30},{"k":"2","d":18,"f":"indoor","t":24}]');
select pg_temp.mk('G', 'S', '2026-09-09', '2026-09-09 09:00+00', 'field', 'barebow',
  '[{"k":"1","d":50,"f":"field"},{"k":"2","d":null,"m":false,"f":"field"}]');
select pg_temp.mk('H', 'S', '2026-09-14', '2026-09-14 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122","x":true,"t":36},{"k":"2","d":50,"f":"80","t":20},{"k":"3","d":30,"f":"80","t":10}]');
select pg_temp.mk('I', 'S', '2026-09-08', '2026-09-08 09:00+00', 'outdoor', 'recurve',
  '[{"k":"a","d":30,"f":"80","t":6},{"k":"B","d":50,"f":"80","t":9}]');
select pg_temp.mk('J', 'S', '2026-09-15', '2026-09-15 09:00+00', 'outdoor', 'recurve', '[]');
-- 仲間の完了: Sが所有者でなく、所有者Oと同じチームのため読める（Q）。
-- 対象外: 削除済み（K）、入力中（P）、同じチームでない利用者Uの完了で読めない（R）。
select pg_temp.mk('K', 'S', '2026-09-12', '2026-09-12 11:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":50,"f":"80","t":15}]', 'completed', true);
select pg_temp.mk('P', 'S', '2026-09-12', '2026-09-12 12:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":50,"f":"80","t":15}]', 'in_progress');
select pg_temp.mk('Q', 'O', '2026-09-12', '2026-09-12 13:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":50,"f":"80","t":15}]');
select pg_temp.mk('R', 'U', '2026-09-12', '2026-09-12 14:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":50,"f":"80","t":15}]');
insert into public.teams (id, name) values (pg_temp.id('T'), 'T');
insert into public.team_members (team_id, user_id, role)
values (pg_temp.id('T'), pg_temp.id('O'), 'admin'), (pg_temp.id('T'), pg_temp.id('S'), 'member');

-- ============================================================
-- 定義
-- ============================================================

select is(
  (select jsonb_agg(jsonb_build_array(p.proname, p.prosecdef, p.provolatile) order by p.proname)
   from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname in ('rounds_export', 'distances_export')),
  '[["distances_export", true, "s"], ["rounds_export", true, "s"]]'::jsonb,
  '出力の2関数は、持ち主の権限で動き、読取専用（STABLE）である'
);

-- ============================================================
-- 一覧の関数との照合（利用者S）
-- ============================================================

create temp table re_distance_key as
select id, round_id::text || '#' || row_number() over (partition by round_id order by position_key, id) as key
from public.distances where disabled_at is null;
grant select on re_distance_key to authenticated;

select set_config('request.jwt.claim.sub', pg_temp.id('S')::text, true);
set local role authenticated;

-- 一覧の全ページを起点のIDでたどった、IDの並び。
create function pg_temp.walk(
  p_unit text, p_date text, p_score text, p_format text, p_bow text, p_from date, p_to date,
  p_min bigint, p_max bigint, p_distances jsonb, p_distance jsonb, p_owner_ids uuid[] default null
) returns uuid[]
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_rows jsonb;
  v_after uuid := null;
  v_ids uuid[] := '{}';
begin
  for v_n in 1..50 loop
    if p_unit = 'round' then
      v_page := public.rounds_list(p_date, p_score, p_format, p_bow, v_after, 3, p_from, p_to, p_min, p_max, p_distances, p_owner_ids);
      v_rows := v_page -> 'rounds';
    else
      v_page := public.distances_list(p_date, p_score, p_format, p_bow, v_after, 3, p_from, p_to, p_min, p_max, p_distances, p_distance, p_owner_ids);
      v_rows := v_page -> 'distances';
    end if;
    v_ids := v_ids || array(select (e.v ->> 'id')::uuid from jsonb_array_elements(v_rows) with ordinality as e(v, n) order by e.n);
    exit when not (v_page ->> 'has_more')::boolean;
    v_after := (v_rows -> -1 ->> 'id')::uuid;
  end loop;
  return v_ids;
end;
$$;

-- 条件の組の全件。距離の行は距離単位だけで指定する。得点の範囲と日付は、境界の点と日付を含む。
create temp table re_compare as
select c.*,
  pg_temp.walk(c.unit, c.date_dir, c.score_dir, c.format, c.bow, c.date_from, c.date_to, c.score_min, c.score_max, c.distances, c.distance, c.owner_ids) as listed,
  pg_temp.ids(
    case c.unit
      when 'round' then public.rounds_export(c.date_dir, c.score_dir, c.format, c.bow, null, 1, c.date_from, c.date_to, c.score_min, c.score_max, c.distances, c.owner_ids)
      else public.distances_export(c.date_dir, c.score_dir, c.format, c.bow, null, 1, c.date_from, c.date_to, c.score_min, c.score_max, c.distances, c.distance, c.owner_ids)
    end
  ) as exported
from (
  select u.unit, dd.date_dir, sd.score_dir, f.format, b.bow, r.date_from, r.date_to, s.score_min, s.score_max, ds.distances, dr.distance, o.owner_ids
  from (values ('round'), ('distance')) as u(unit)
  cross join (values ('desc'), ('asc')) as dd(date_dir)
  cross join (values (null::text), ('desc'), ('asc')) as sd(score_dir)
  cross join (values (null::text), ('outdoor'), ('indoor'), ('field')) as f(format)
  cross join (values (null::text), ('recurve')) as b(bow)
  cross join (values (null::date, null::date), ('2026-09-10'::date, '2026-09-12'::date)) as r(date_from, date_to)
  cross join (values (null::bigint, null::bigint), (150::bigint, 300::bigint)) as s(score_min, score_max)
  cross join (values
    (null::jsonb),
    ('[{"distance": 50}, {"distance": 30}]'::jsonb),
    ('[{"distance": 70, "arrows_per_end": 6, "target_face_id": "a1000000-0000-0000-0000-000000000001"}, {"distance": 50, "arrows_per_end": 6, "target_face_id": "a1000000-0000-0000-0000-000000000002"}]'::jsonb)
  ) as ds(distances)
  cross join (values
    (null::jsonb),
    ('{"distance": 50}'::jsonb),
    ('{"distance": 50, "arrows_per_end": 6, "target_face_id": "a1000000-0000-0000-0000-000000000002"}'::jsonb)
  ) as dr(distance)
  cross join (values (null::uuid[]), (array[pg_temp.id('O')])) as o(owner_ids)
  where u.unit = 'distance' or dr.distance is null
) as c;

select is(
  (select string_agg(to_jsonb(c)::text, E'\n') from (select * from re_compare where unit = 'round' and exported is distinct from listed limit 5) as c),
  null,
  'ラウンド単位の初回の全IDは、全ての条件の組で一覧の関数の全ページと同じ対象と順である'
);

select is(
  (select string_agg(to_jsonb(c)::text, E'\n') from (select * from re_compare where unit = 'distance' and exported is distinct from listed limit 5) as c),
  null,
  '距離単位の初回の全IDは、全ての条件の組で一覧の関数の全ページと同じ対象と順である'
);

select ok(
  (select count(*) from re_compare where unit = 'round' and cardinality(listed) > 3) > 0
  and (select count(distinct listed) from re_compare
       where unit = 'round' and format is null and bow is null and date_from is null and score_min is null and distances is null and owner_ids is null) >= 4,
  'ラウンド単位の照合は、複数ページになる結果と、並びの指定で順が入れ替わる結果を含む'
);

select ok(
  (select count(*) from re_compare where unit = 'distance' and cardinality(listed) > 3) > 0
  and (select count(distinct listed) from re_compare
       where unit = 'distance' and format is null and bow is null and date_from is null and score_min is null and distances is null and distance is null and owner_ids is null) >= 4,
  '距離単位の照合は、複数ページになる結果と、並びの指定で順が入れ替わる結果を含む'
);

select ok(
  (select count(*) from re_compare where distances is not null and cardinality(listed) > 0 and unit = 'round') > 0
  and (select count(*) from re_compare where distances is not null and cardinality(listed) > 0 and unit = 'distance') > 0
  and (select count(*) from re_compare where distance is not null and cardinality(listed) > 0) > 0
  and (select count(*) from re_compare where owner_ids is not null and cardinality(listed) > 0 and unit = 'round') > 0
  and (select count(*) from re_compare where owner_ids is not null and cardinality(listed) > 0 and unit = 'distance') > 0,
  '照合は、距離の構成、距離の行、仲間の所有者の指定に一致する結果が0件でない組を含む'
);

-- ============================================================
-- 初回の全IDと項目
-- ============================================================

select results_eq(
  $$select l.n,
      pg_temp.ids(r.result) = pg_temp.walk('round', 'desc', null, null, null, null, null, null, null, null, null),
      cardinality(pg_temp.ids(r.result)) = (select count(distinct id) from unnest(pg_temp.ids(r.result)) as id),
      jsonb_array_length(r.result -> 'items') = least(11, l.n),
      pg_temp.item_rounds(r.result) = (pg_temp.ids(r.result))[1:least(11, l.n)]
    from (values (12), (11), (10)) as l(n)
    cross join lateral (select pg_temp.rx(null, l.n) as result) as r
    order by l.n desc$$,
  $$values (12, true, true, true, true), (11, true, true, true, true), (10, true, true, true, true)$$,
  'ラウンド単位の初回は、対象（11件）が件数より少ない・同じ・1件多いときに、重複のない全IDと、先頭から件数以下の項目をIDと同じ順に返す'
);

select results_eq(
  $$with expected as (select pg_temp.walk('distance', 'desc', null, null, null, null, null, null, null, null, null) as ids)
    select l.offset_n,
      pg_temp.ids(r.result) = e.ids,
      cardinality(pg_temp.ids(r.result)) = (select count(distinct id) from unnest(pg_temp.ids(r.result)) as id),
      jsonb_array_length(r.result -> 'items') = least(cardinality(e.ids), cardinality(e.ids) + l.offset_n),
      pg_temp.item_keys(r.result) = (
        select array_agg(k.key order by i.n)
        from unnest(e.ids) with ordinality as i(id, n)
        join re_distance_key k on k.id = i.id
        where i.n <= cardinality(e.ids) + l.offset_n
      )
    from expected e
    cross join (values (1), (0), (-1)) as l(offset_n)
    cross join lateral (select pg_temp.dx(null, cardinality(e.ids) + l.offset_n) as result) as r
    order by l.offset_n desc$$,
  $$values (1, true, true, true, true), (0, true, true, true, true), (-1, true, true, true, true)$$,
  '距離単位の初回は、対象が件数より少ない・同じ・1件多いときに、重複のない全IDと、先頭から件数以下の項目をIDと同じ順に返す'
);

select is(
  public.rounds_export('desc', null, 'indoor', 'compound', null, 500),
  '{"ids": [], "items": []}'::jsonb,
  'ラウンド単位は、対象がなければnullでなく空のIDと項目を返す'
);

select is(
  public.distances_export('desc', null, 'indoor', 'compound', null, 2000),
  '{"ids": [], "items": []}'::jsonb,
  '距離単位は、対象がなければnullでなく空のIDと項目を返す'
);

-- ============================================================
-- 続き
-- ============================================================

select results_eq(
  $$select pg_temp.item_rounds(r.result), r.result -> 'ids'
    from (select pg_temp.rx(array[pg_temp.id('A'), pg_temp.id('J'), pg_temp.id('B')], 500, 'asc', 'desc', 'field', null, array[pg_temp.id('U')]) as result) as r$$,
  $$values (array[pg_temp.id('A'), pg_temp.id('J'), pg_temp.id('B')], '[]'::jsonb)$$,
  'ラウンド単位の続きは、所有者の指定を含む条件に一致しないIDでも、条件を適用し直さず、指定した順の全項目と空のIDを返す'
);

select results_eq(
  $$select pg_temp.item_keys(r.result), r.result -> 'ids'
    from (select pg_temp.dx(array[pg_temp.did('I', 'a'), pg_temp.did('A', '2'), pg_temp.did('H', '3')], 2000, 'asc', 'desc', 'field', null, array[pg_temp.id('U')]) as result) as r$$,
  $$values (array[pg_temp.id('I')::text || '#2', pg_temp.id('A')::text || '#2', pg_temp.id('H')::text || '#2'], '[]'::jsonb)$$,
  '距離単位の続きは、所有者の指定を含む条件に一致しないIDでも、条件を適用し直さず、指定した順の全項目と空のIDを返す'
);

-- ============================================================
-- 対象
-- ============================================================

select ok(
  pg_temp.id('Q') = any (pg_temp.ids(pg_temp.rx(null)))
  and not (pg_temp.ids(pg_temp.rx(null)) && array[pg_temp.id('K'), pg_temp.id('P'), pg_temp.id('R')]),
  'ラウンド単位の初回は、仲間が所有者の完了を返し、削除済み、入力中、読めないラウンドを返さない'
);

reset role;
create temp table re_excluded_distance as
select pg_temp.did('K', '1') as k, pg_temp.did('P', '1') as p, pg_temp.did('Q', '1') as q, pg_temp.did('R', '1') as r,
  pg_temp.did('H', '1') as h;
grant select on re_excluded_distance to authenticated;
set local role authenticated;

select ok(
  (select q = any (pg_temp.ids(pg_temp.dx(null)))
    and not (pg_temp.ids(pg_temp.dx(null)) && array[k, p, r, h]) from re_excluded_distance),
  '距離単位の初回は、仲間が所有者の完了の距離を返し、削除済み、入力中、読めないラウンドの距離と、無効な距離を返さない'
);

select is(
  pg_temp.item_rounds(pg_temp.rx(array[pg_temp.id('K'), pg_temp.id('P'), pg_temp.id('A'), pg_temp.id('Q'), pg_temp.id('R')])),
  array[pg_temp.id('A'), pg_temp.id('Q')],
  'ラウンド単位の続きは、仲間が所有者の完了を返し、削除済み、入力中、読めないラウンドを指定しても返さない'
);

select is(
  (select pg_temp.item_keys(pg_temp.dx(array[k, p, pg_temp.did('A', '1'), q, r, h])) from re_excluded_distance),
  array[pg_temp.id('A')::text || '#1', pg_temp.id('Q')::text || '#1'],
  '距離単位の続きは、仲間が所有者の完了の距離を返し、削除済み、入力中、読めないラウンドの距離と、無効な距離を指定しても返さない'
);

-- ============================================================
-- 返す内容
-- ============================================================

reset role;
-- Y: 位置の順と違う順で作った屋外12エンド×3射の距離。先頭の距離は無効で、3番目の位置の距離は矢がない。
-- Yの射手は、番号1が名前のあるS、番号2が名前を決めていないN、番号3が利用者に紐づかない射手である。
insert into public.rounds (id, name, date, format, bow_type, status)
values (pg_temp.id('Y'), '大会,"午後"', '2026-07-20', 'outdoor', 'compound', 'completed');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('Y'), pg_temp.id('S')), (pg_temp.id('Y'), pg_temp.id('N'));
insert into public.round_shooters (round_id, shooter_number, user_id) values
  (pg_temp.id('Y'), 1, pg_temp.id('S')), (pg_temp.id('Y'), 2, pg_temp.id('N')), (pg_temp.id('Y'), 3, null);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, disabled_at) values
  ('e1000000-0000-0000-0000-000000000003', pg_temp.id('Y'), '3', 30, 12, 3, pg_temp.face('80'), null),
  ('e1000000-0000-0000-0000-000000000001', pg_temp.id('Y'), '1', 90, 12, 3, pg_temp.face('122'), now()),
  ('e1000000-0000-0000-0000-000000000002', pg_temp.id('Y'), '2', 70, 12, 3, pg_temp.face('122'), null);
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, disabled_at)
select pg_temp.id('Y'), d::uuid, e, n, m, s, i, case when x then now() end
from (values
  ('e1000000-0000-0000-0000-000000000002', 10, 3, 1, 'M', 0, false),
  ('e1000000-0000-0000-0000-000000000002', 10, 1, 3, '9', 9, false),
  ('e1000000-0000-0000-0000-000000000002', 2, 3, 2, 'X', 10, false),
  ('e1000000-0000-0000-0000-000000000002', 2, 1, 1, '10', 10, false),
  ('e1000000-0000-0000-0000-000000000002', 2, 2, 1, '8', 8, true),
  ('e1000000-0000-0000-0000-000000000001', 1, 1, 1, 'X', 10, false)
) as v(d, e, n, m, s, i, x);
-- Zは距離がない。Wは位置の順に3距離の屋外6エンド×6射で、2番目と3番目の距離に矢がある。Wの番号1はOで、Yの番号1と別の利用者である。
select pg_temp.mk('Z', 'S', '2026-07-19', '2026-07-19 09:00+00', 'outdoor', 'recurve', '[]');
select pg_temp.mk('W', 'S', '2026-07-01', '2026-07-01 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122","t":6},{"k":"2","d":50,"f":"80","t":2},{"k":"3","d":30,"f":"80","t":1}]');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('W'), pg_temp.id('O'));
update public.round_shooters set user_id = pg_temp.id('O') where round_id = pg_temp.id('W') and shooter_number = 1;
create temp table re_w as select pg_temp.did('W', '2') as second, pg_temp.did('W', '3') as third;
grant select on re_w to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('S')::text, true);

-- GはフィールドのMarkedの50mと、Unmarkedの未定の距離を持つ。
select is(
  pg_temp.rx(array[pg_temp.id('Y'), pg_temp.id('G')]) -> 'items',
  jsonb_build_array(
    jsonb_build_array(
      pg_temp.id('Y'), '大会,"午後"', '2026-07-20', 'outdoor', 'compound',
      jsonb_build_array(
        jsonb_build_array(1, true, 70, 3, 12, pg_temp.face('122'),
          '[[2, 1, "10", 10, 1, "Saki"], [2, 3, "X", 10, 2, null], [10, 1, "9", 9, 3, null], [10, 3, "M", 0, 1, "Saki"]]'::jsonb),
        jsonb_build_array(2, true, 30, 3, 12, pg_temp.face('80'), '[]'::jsonb)
      )
    ),
    jsonb_build_array(
      pg_temp.id('G'), 'G', '2026-09-09', 'field', 'barebow',
      jsonb_build_array(
        jsonb_build_array(1, true, 50, 3, 12, pg_temp.face('field'), '[]'::jsonb),
        jsonb_build_array(2, false, null, 3, 12, pg_temp.face('field'), '[]'::jsonb)
      )
    )
  ),
  'ラウンドの項目は、属性と、有効な距離を射つ順に1からの番号とMarkedで持ち、有効な矢をエンドとマス番号の順に返して、矢のない距離は空の矢にする'
);

select is(
  pg_temp.rx(array[pg_temp.id('Z')]) -> 'items',
  jsonb_build_array(jsonb_build_array(pg_temp.id('Z'), 'Z', '2026-07-19', 'outdoor', 'recurve', '[]'::jsonb)),
  '距離のないラウンドは、空の距離の項目になる'
);

select is(
  (select pg_temp.dx(array[second, third]) -> 'items' from re_w),
  jsonb_build_array(
    jsonb_build_array(pg_temp.id('W'), 'W', '2026-07-01', 'outdoor', 'recurve', jsonb_build_array(
      jsonb_build_array(2, true, 50, 6, 6, pg_temp.face('80'), '[[1, 1, "X", 10, 1, "Oka"], [1, 2, "X", 10, 1, "Oka"]]'::jsonb))),
    jsonb_build_array(pg_temp.id('W'), 'W', '2026-07-01', 'outdoor', 'recurve', jsonb_build_array(
      jsonb_build_array(3, true, 30, 6, 6, pg_temp.face('80'), '[[1, 1, "X", 10, 1, "Oka"]]'::jsonb)))
  ),
  '距離単位の項目は、属性と該当の距離とその矢だけを持ち、番号は元の2と3である'
);

select is(
  pg_temp.arrow_shooters(pg_temp.rx(array[pg_temp.id('Y'), pg_temp.id('W')])),
  array[
    '大会,"午後"#1 2-1 1 Saki', '大会,"午後"#1 2-3 2 (null)', '大会,"午後"#1 10-1 3 (null)', '大会,"午後"#1 10-3 1 Saki',
    'W#1 1-1 1 Oka', 'W#1 1-2 1 Oka', 'W#1 1-3 1 Oka', 'W#1 1-4 1 Oka', 'W#1 1-5 1 Oka', 'W#1 1-6 1 Oka',
    'W#2 1-1 1 Oka', 'W#2 1-2 1 Oka', 'W#3 1-1 1 Oka'
  ],
  'ラウンド単位の矢は射手の番号と名前を矢ごとに持ち、名前のない利用者と紐づかない射手の名前はnullで、ラウンドをまたいで名前が混ざらない'
);

select is(
  (select pg_temp.arrow_shooters(pg_temp.dx(array['e1000000-0000-0000-0000-000000000002', second, third])) from re_w),
  array[
    '大会,"午後"#1 2-1 1 Saki', '大会,"午後"#1 2-3 2 (null)', '大会,"午後"#1 10-1 3 (null)', '大会,"午後"#1 10-3 1 Saki',
    'W#2 1-1 1 Oka', 'W#2 1-2 1 Oka', 'W#3 1-1 1 Oka'
  ],
  '距離単位の矢は射手の番号と名前を矢ごとに持ち、名前のない利用者と紐づかない射手の名前はnullで、ラウンドをまたいで名前が混ざらない'
);

select ok(
  not exists (
    select 1 from jsonb_array_elements(pg_temp.dx(null) -> 'items') as e(v)
    where (e.v ->> 0)::uuid = pg_temp.id('Z')
  )
  and exists (
    select 1 from jsonb_array_elements(pg_temp.dx(null) -> 'items') as e(v)
    where (e.v ->> 0)::uuid = pg_temp.id('W')
  ),
  '距離単位は、距離のないラウンドの項目を返さない'
);

-- ============================================================
-- 引数のIDは読める範囲を広げない（持ち主の権限で読むため、関数の中の判定を確かめる）
-- ============================================================
-- Rは、Sのチームに属さないUだけが所有者の、距離と矢を持つ完了のラウンドである。

select is(
  jsonb_build_array(pg_temp.rx(null, p_owner_ids => array[pg_temp.id('U')]), pg_temp.dx(null, p_owner_ids => array[pg_temp.id('U')])),
  '[{"ids": [], "items": []}, {"ids": [], "items": []}]'::jsonb,
  '所有者の指定がチーム外の利用者だけなら、出力の2関数は空のIDと項目を返す'
);

select is(
  pg_temp.rx(null, p_owner_ids => array[pg_temp.id('S'), pg_temp.id('U')]),
  pg_temp.rx(null, p_owner_ids => array[pg_temp.id('S')]),
  'ラウンド単位は、所有者の指定にチーム外の利用者を足しても、そのラウンドが増えない'
);

select is(
  pg_temp.dx(null, p_owner_ids => array[pg_temp.id('S'), pg_temp.id('U')]),
  pg_temp.dx(null, p_owner_ids => array[pg_temp.id('S')]),
  '距離単位は、所有者の指定にチーム外の利用者を足しても、その距離が増えない'
);

select is(
  pg_temp.rx(array[pg_temp.id('A'), pg_temp.id('R'), 'e0000000-0000-0000-0000-00000000ffff'::uuid, pg_temp.id('Q')]),
  pg_temp.rx(array[pg_temp.id('A'), pg_temp.id('Q')]),
  'ラウンド単位の続きは、読めないIDと存在しないIDを混ぜても、読めるラウンドの項目の並びと内容が変わらない'
);

reset role;
create temp table re_mixed as
select pg_temp.did('A', '1') as a, pg_temp.did('R', '1') as r, pg_temp.did('Q', '1') as q;
grant select on re_mixed to authenticated;
set local role authenticated;

select is(
  (select pg_temp.dx(array[a, r, 'e0000000-0000-0000-0000-00000000ffff'::uuid, q]) from re_mixed),
  (select pg_temp.dx(array[a, q]) from re_mixed),
  '距離単位の続きは、読めない距離と存在しないIDを混ぜても、読める距離の項目の並びと内容が変わらない'
);

select is(
  (select jsonb_array_length(pg_temp.rx(array[pg_temp.id('A'), pg_temp.id('Q')]) -> 'items') || ':' || jsonb_array_length(pg_temp.dx(array[a, q]) -> 'items') from re_mixed),
  '2:2',
  '前提: 続きの比較の対象は、読めるラウンドと距離が2件ずつ返る'
);

select set_config('request.jwt.claim.sub', '', true);

select is(
  (select jsonb_build_array(pg_temp.rx(null), pg_temp.rx(array[pg_temp.id('A')]), pg_temp.dx(null), pg_temp.dx(array[a])) from re_mixed),
  '[{"ids": [], "items": []}, {"ids": [], "items": []}, {"ids": [], "items": []}, {"ids": [], "items": []}]'::jsonb,
  '利用者IDの無い呼び出しは、出力の初回も続きも空である'
);

select * from finish();
rollback;
