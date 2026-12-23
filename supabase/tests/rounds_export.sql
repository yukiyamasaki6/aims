-- 点数一覧のCSV出力の読取の関数rounds_exportの振る舞いを確認する。
--   - 初回の全IDと項目。一覧の関数（rounds_list）との対象と順の一致
--   - 続きの項目（今も条件に一致し、読めるものだけ）、返す内容
--   - 近射と小計入力の距離の項目、得点順で近射が末尾に並ぶこと
-- 対象の範囲（読める完了した有効な記録、所有者の指定）はhistory_rounds.sqlで、関数の実行権限と持ち主の権限で動くことはrls_matrix.sqlで固定している。

begin;

select plan(14);

create temp table re_id (alias text primary key, id uuid not null);
insert into re_id (alias, id)
select alias, ('e0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
from unnest(array[
  'S', 'O',
  'A', 'B', 'C', 'DD', 'E', 'F', 'G', 'H', 'I', 'J',
  'K', 'P', 'Q', 'R',
  'Y', 'Z', 'W', 'T', 'U', 'N',
  'XB1', 'XB2', 'XT'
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
  insert into public.round_owners (round_id, user_id, shooter_number) values (v_round, pg_temp.id(p_owner), 1);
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

-- 全ての利用者（re_idの全ID。利用者でないIDは一致しない）。所有者に指定し、利用者で絞り込まない。
create function pg_temp.everyone() returns uuid[]
language sql stable
as $$ select array_agg(id) from re_id $$;

-- 出力の関数の呼び出し。所有者は全員を指定し、条件を省くと指定なしにする。
create function pg_temp.rx(
  p_ids uuid[], p_limit int default 500, p_date text default 'desc', p_score text default null,
  p_format text default null, p_bow text default null,
  p_category text default null, p_weather text default null, p_wind text default null
) returns jsonb
language sql stable
as $$ select public.rounds_export(pg_temp.everyone(), p_date, p_score, p_format, p_bow, p_ids, p_limit, null, null, null, p_category, p_weather, p_wind) $$;

-- 応答のIDの並び。
create function pg_temp.ids(p_result jsonb) returns uuid[]
language sql immutable
as $$ select coalesce(array_agg(e.v::uuid order by e.n), '{}') from jsonb_array_elements_text(p_result -> 'ids') with ordinality as e(v, n) $$;

-- 項目の、ラウンドのIDの並び。項目はIDを持たないため、名前(pg_temp.mkは別名を名前にする)から引く。
create function pg_temp.item_rounds(p_result jsonb) returns uuid[]
language sql stable
as $$ select coalesce(array_agg(pg_temp.id(e.v ->> 'name') order by e.n), '{}') from jsonb_array_elements(p_result -> 'items') with ordinality as e(v, n) $$;

-- 項目の矢を、返した順に「ラウンドの名前#距離の番号 エンド-マス 射手の番号 射手の名前」で表す。射手の名前がnullのとき(持ち主の無い番号)は(null)にする。
create function pg_temp.arrow_shooters(p_result jsonb) returns text[]
language sql immutable
as $$
  select coalesce(array_agg(
    format('%s#%s %s-%s %s %s', i.v ->> 'name', d.v ->> 'number', a.v ->> 'endNumber', a.v ->> 'shotNumber', a.v ->> 'shooterNumber', coalesce(a.v ->> 'shooterName', '(null)'))
    order by i.n, d.n, a.n), '{}')
  from jsonb_array_elements(p_result -> 'items') with ordinality as i(v, n)
  cross join lateral jsonb_array_elements(i.v -> 'distances') with ordinality as d(v, n)
  cross join lateral jsonb_array_elements(d.v -> 'shots') with ordinality as a(v, n)
$$;

-- 利用者はS（呼び出し元）、O（Sと同じチーム）、U（別の利用者）、N（Sと同じラウンドの共同所有者）。
insert into auth.users (id) select id from re_id where alias in ('S', 'O', 'U', 'N');
update public.users set name = 'Saki' where id = pg_temp.id('S');
update public.users set name = 'Oka' where id = pg_temp.id('O');
update public.users set name = 'Nao' where id = pg_temp.id('N');

-- ============================================================
-- Fixture: 一覧との照合（Sの完了のラウンド）
-- ============================================================
-- 日付と合計点が同じ組（B、C、DD、E）を含み、CとDDは作成時刻まで同じでIDだけが違う（値そのものが同順位の並びの検証対象）。
-- Hは無効な先頭の距離、Iは照合順序Cと言語の照合順序で順が変わる位置のキー（'B'と'a'）、Jは距離なし、GはUnmarkedの距離を持つ。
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
-- XB1・XB2は射数120・30の近射で、実施日はXB2が新しい。得点順では、合計点0のJを含む全ての得点のあるラウンドの後に並ぶ。
insert into public.rounds (id, name, date, created_at, format, bow_type, status, mode, arrow_count) values
  (pg_temp.id('XB1'), 'XB1', '2026-09-12', '2026-09-12 08:00+00', 'outdoor', 'recurve', 'completed', 'blank_bale', 120),
  (pg_temp.id('XB2'), 'XB2', '2026-09-16', '2026-09-16 09:00+00', 'outdoor', 'recurve', 'completed', 'blank_bale', 30);
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('XB1'), pg_temp.id('S'), 1),
  (pg_temp.id('XB2'), pg_temp.id('S'), 1);
-- 区分・天気・風の照合（一覧・距離単位の一覧・出力が同じ対象を選ぶ）のために、完了のラウンドに設定を散らす。
-- 設定していないラウンド（練習・天気なし・風なし）は、XB1・DD以外の残りである。3つの組合せごとに結果が変わるようにする。
--   A・E・H・XB2: 試合・晴・弱  B: 試合・晴・無  C: 試合・雨・弱  J: 試合・天気なし・風なし
--   DD: 練習・晴・弱  F: 練習・晴・風なし  G: 練習・天気なし・弱  I: 練習・雨・風なし
update public.rounds r set category = v.category, weather = v.weather, wind = v.wind
from (values
  ('A', 'match', 'sunny', 'weak'), ('E', 'match', 'sunny', 'weak'), ('H', 'match', 'sunny', 'weak'), ('XB2', 'match', 'sunny', 'weak'),
  ('B', 'match', 'sunny', 'calm'), ('C', 'match', 'rain', 'weak'), ('J', 'match', null, null),
  ('DD', 'practice', 'sunny', 'weak'), ('F', 'practice', 'sunny', null), ('G', 'practice', null, 'weak'), ('I', 'practice', 'rain', null)
) as v (alias, category, weather, wind)
where r.id = pg_temp.id(v.alias);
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
update public.rounds set category = 'match', weather = 'sunny', wind = 'weak' where id = pg_temp.id('Q');
insert into public.teams (id, name) values (pg_temp.id('T'), 'T');
insert into public.team_members (team_id, user_id, role)
values (pg_temp.id('T'), pg_temp.id('O'), 'admin'), (pg_temp.id('T'), pg_temp.id('S'), 'member');

-- ============================================================
-- 一覧の関数との照合（利用者S）
-- ============================================================

select set_config('request.jwt.claim.sub', pg_temp.id('S')::text, true);
set local role authenticated;

-- 一覧の全ページを、返したafterでたどった、IDの並び。
create function pg_temp.walk(
  p_date text, p_score text, p_format text, p_bow text, p_from date, p_to date,
  p_distances jsonb, p_owner_ids uuid[]
) returns uuid[]
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids uuid[] := '{}';
begin
  for v_n in 1..50 loop
    v_page := public.rounds_list(p_owner_ids, p_date, p_score, p_format, p_bow, v_after, 3, p_from, p_to, p_distances);
    v_ids := v_ids || array(select (e.v ->> 'id')::uuid from jsonb_array_elements(v_page -> 'rounds') with ordinality as e(v, n) order by e.n);
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
  end loop;
  return v_ids;
end;
$$;

-- 条件の組の全件。日付は境界の日付を含む。
create temp table re_compare as
select c.*,
  pg_temp.walk(c.date_dir, c.score_dir, c.format, c.bow, c.date_from, c.date_to, c.distances, c.owner_ids) as listed,
  pg_temp.ids(public.rounds_export(c.owner_ids, c.date_dir, c.score_dir, c.format, c.bow, null, 1, c.date_from, c.date_to, c.distances)) as exported
from (
  select dd.date_dir, sd.score_dir, f.format, b.bow, r.date_from, r.date_to, ds.distances, o.owner_ids
  from (values ('desc'), ('asc')) as dd(date_dir)
  cross join (values (null::text), ('desc'), ('asc')) as sd(score_dir)
  cross join (values (null::text), ('outdoor'), ('indoor'), ('field')) as f(format)
  cross join (values (null::text), ('recurve')) as b(bow)
  cross join (values (null::date, null::date), ('2026-09-10'::date, '2026-09-12'::date)) as r(date_from, date_to)
  cross join (values
    (null::jsonb),
    ('[{"distance": 50}, {"distance": 30}]'::jsonb),
    ('[{"distance": 70, "target_face_id": "a1000000-0000-0000-0000-000000000001"}, {"distance": 50, "target_face_id": "a1000000-0000-0000-0000-000000000002"}]'::jsonb)
  ) as ds(distances)
  cross join (values (pg_temp.everyone()), (array[pg_temp.id('O')])) as o(owner_ids)
) as c;

select is(
  (select string_agg(to_jsonb(c)::text, E'\n') from (select * from re_compare where exported is distinct from listed limit 5) as c),
  null,
  '初回の全IDは、全ての条件の組で一覧の関数の全ページと同じ対象と順である'
);

select ok(
  (select count(*) from re_compare where cardinality(listed) > 3) > 0
  and (select count(distinct listed) from re_compare
       where format is null and bow is null and date_from is null and distances is null and owner_ids <> array[pg_temp.id('O')]) >= 4,
  '照合は、複数ページになる結果と、並びの指定で順が入れ替わる結果を含む'
);

select ok(
  (select count(*) from re_compare where distances is not null and cardinality(listed) > 0) > 0
  and (select count(*) from re_compare where owner_ids = array[pg_temp.id('O')] and cardinality(listed) > 0) > 0,
  '照合は、距離の構成、仲間の所有者の指定に一致する結果が0件でない組を含む'
);

-- 区分・天気・風の8組（それぞれ、指定なしか1つの値）で、一覧・距離単位の一覧・出力が同じ対象を選ぶ。
create function pg_temp.walk_attr(p_category text, p_weather text, p_wind text) returns uuid[]
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids uuid[] := '{}';
begin
  for v_n in 1..50 loop
    v_page := public.rounds_list(pg_temp.everyone(), 'desc', null, null, null, v_after, 3, null, null, null, p_category, p_weather, p_wind);
    v_ids := v_ids || array(select (e.v ->> 'id')::uuid from jsonb_array_elements(v_page -> 'rounds') with ordinality as e(v, n) order by e.n);
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
  end loop;
  return v_ids;
end;
$$;

-- 距離単位の一覧の全ページで返した距離が属するラウンドのIDの集合。
create function pg_temp.distance_rounds_attr(p_category text, p_weather text, p_wind text) returns uuid[]
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids uuid[] := '{}';
begin
  for v_n in 1..50 loop
    v_page := public.distances_list(pg_temp.everyone(), 'desc', null, null, null, v_after, 3, null, null, null, p_category, p_weather, p_wind);
    v_ids := v_ids || array(select (e.v ->> 'round_id')::uuid from jsonb_array_elements(v_page -> 'distances') as e(v));
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
  end loop;
  return array(select distinct x from unnest(v_ids) as x order by x);
end;
$$;

-- 距離を1つ以上持つラウンド（無効でない距離）だけに絞った、IDの並び。距離単位の一覧は、距離を持たないラウンドを返さない。
create function pg_temp.with_distances(p_ids uuid[]) returns uuid[]
language sql stable
as $$
  select coalesce(array_agg(x.id order by x.n), '{}')
  from unnest(p_ids) with ordinality as x(id, n)
  where exists (select 1 from public.distances d where d.round_id = x.id and d.disabled_at is null)
$$;

create temp table re_attr as
select c.*,
  pg_temp.walk_attr(c.category, c.weather, c.wind) as listed,
  pg_temp.ids(public.rounds_export(pg_temp.everyone(), 'desc', null, null, null, null, 1, null, null, null, c.category, c.weather, c.wind)) as exported,
  pg_temp.distance_rounds_attr(c.category, c.weather, c.wind) as distance_rounds
from (
  select cat.category, w.weather, wi.wind
  from (values (null::text), ('match')) as cat(category)
  cross join (values (null::text), ('sunny')) as w(weather)
  cross join (values (null::text), ('weak')) as wi(wind)
) as c;

select is(
  (select string_agg(to_jsonb(c)::text, E'\n') from (
    select * from re_attr
    where exported is distinct from listed
      or distance_rounds is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(pg_temp.with_distances(listed)) as x)
    limit 5) as c),
  null,
  '区分・天気・風の8組の全てで、出力の全IDはラウンド単位の一覧の全ページと同じ対象と順で、距離単位の一覧が返す距離のラウンドは、その一覧から距離を持たないラウンドを除いたものと同じである'
);

select ok(
  (select count(*) from re_attr) = 8
  and (select count(*) from re_attr where cardinality(listed) > 3) > 0
  and (select count(*) from re_attr where cardinality(listed) = 0) = 0
  and (select count(distinct listed) from re_attr) = 8,
  '区分・天気・風の照合は、8組で、複数ページになる結果を含み、結果が0件の組を含まず、組ごとに結果が違う'
);

-- ============================================================
-- 初回の全IDと項目
-- ============================================================

select results_eq(
  $$select l.n,
      pg_temp.ids(r.result) = pg_temp.walk('desc', null, null, null, null, null, null, pg_temp.everyone()),
      cardinality(pg_temp.ids(r.result)) = (select count(distinct id) from unnest(pg_temp.ids(r.result)) as id),
      jsonb_array_length(r.result -> 'items') = least(13, l.n),
      pg_temp.item_rounds(r.result) = (pg_temp.ids(r.result))[1:least(13, l.n)]
    from (values (14), (13), (12)) as l(n)
    cross join lateral (select pg_temp.rx(null, l.n) as result) as r
    order by l.n desc$$,
  $$values (14, true, true, true, true), (13, true, true, true, true), (12, true, true, true, true)$$,
  '初回は、対象（近射2件を含む13件）が件数より少ない・同じ・1件多いときに、重複のない全IDと、先頭から件数以下の項目をIDと同じ順に返す'
);

select is(
  array[
    (pg_temp.ids(pg_temp.rx(null, 500, 'desc', 'desc')))[12:13],
    (pg_temp.ids(pg_temp.rx(null, 500, 'desc', 'asc')))[12:13]
  ],
  array[array[pg_temp.id('XB2'), pg_temp.id('XB1')], array[pg_temp.id('XB2'), pg_temp.id('XB1')]],
  '得点順では、向きによらず近射を合計点0のラウンドを含む全ての得点のあるラウンドの後に、実施日の新しい順で並べる'
);

select is(
  pg_temp.rx(null, 500, 'desc', null, 'indoor', 'compound'),
  '{"ids": [], "items": []}'::jsonb,
  '対象がなければnullでなく空のIDと項目を返す'
);

-- ============================================================
-- 続き
-- ============================================================

select results_eq(
  $$select pg_temp.item_rounds(r.result), r.result -> 'ids'
    from (select pg_temp.rx(array[pg_temp.id('G'), pg_temp.id('B'), pg_temp.id('F'), pg_temp.id('A')], 500, 'asc', 'desc', 'outdoor') as result) as r$$,
  $$values (array[pg_temp.id('B'), pg_temp.id('A')], '[]'::jsonb)$$,
  '続きは、指定したIDのうち今も条件に一致するものの項目を指定した順に返し、空のIDを返す'
);

-- Rは、Sのチームに属さないUだけが所有者の、距離と矢を持つ完了のラウンドである。持ち主の権限で読むため、続きのIDは読める範囲を広げない。
select is(
  pg_temp.item_rounds(pg_temp.rx(array[pg_temp.id('K'), pg_temp.id('P'), pg_temp.id('A'), pg_temp.id('Q'), pg_temp.id('R'), 'e0000000-0000-0000-0000-00000000ffff'::uuid])),
  array[pg_temp.id('A'), pg_temp.id('Q')],
  '続きは、仲間が所有者の完了を返し、削除済み、入力中、読めない、存在しないラウンドを指定しても返さない'
);

-- ============================================================
-- 返す内容
-- ============================================================

reset role;
-- Y: 位置の順と違う順で作った屋外12エンド×3射の距離。先頭の距離は無効で、3番目の位置の距離は矢がない。
-- Yの射手は、番号1が名前のあるSで、番号2が名前のあるN、番号3はどの所有者も持たない。
insert into public.rounds (id, name, date, format, bow_type, status, category, weather, wind)
values (pg_temp.id('Y'), '大会,"午後"', '2026-07-20', 'outdoor', 'compound', 'completed', 'match', 'snow', 'strong');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('Y'), pg_temp.id('S'), 1), (pg_temp.id('Y'), pg_temp.id('N'), 2);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, disabled_at) values
  ('e1000000-0000-0000-0000-000000000003', pg_temp.id('Y'), '3', 30, 12, 3, pg_temp.face('80'), null),
  ('e1000000-0000-0000-0000-000000000001', pg_temp.id('Y'), '1', 90, 12, 3, pg_temp.face('122'), now()),
  ('e1000000-0000-0000-0000-000000000002', pg_temp.id('Y'), '2', 70, 12, 3, pg_temp.face('122'), null);
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
select pg_temp.id('Y'), d::uuid, e, n, m, s, i
from (values
  ('e1000000-0000-0000-0000-000000000002', 10, 3, 1, 'M', 0),
  ('e1000000-0000-0000-0000-000000000002', 10, 1, 3, '9', 9),
  ('e1000000-0000-0000-0000-000000000002', 2, 3, 2, 'X', 10),
  ('e1000000-0000-0000-0000-000000000002', 2, 1, 1, '10', 10),
  ('e1000000-0000-0000-0000-000000000001', 1, 1, 1, 'X', 10)
) as v(d, e, n, m, s, i);
-- Zは距離がない。Wは位置の順に3距離の屋外6エンド×6射で、2番目と3番目の距離に矢がある。Wの番号1はOで、Yの番号1と別の利用者である。
select pg_temp.mk('Z', 'S', '2026-07-19', '2026-07-19 09:00+00', 'outdoor', 'recurve', '[]');
select pg_temp.mk('W', 'S', '2026-07-01', '2026-07-01 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122","t":6},{"k":"2","d":50,"f":"80","t":2},{"k":"3","d":30,"f":"80","t":1}]');
update public.round_owners set shooter_number = null where round_id = pg_temp.id('W') and user_id = pg_temp.id('S');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('W'), pg_temp.id('O'), 1);
-- XTは、小計300の小計入力の距離と、未入力の小計入力の距離を持つ屋外6エンド×6射のラウンドである。
select pg_temp.mk('XT', 'S', '2026-07-02', '2026-07-02 09:00+00', 'outdoor', 'recurve',
  '[{"k":"1","d":70,"f":"122"},{"k":"2","d":50,"f":"122"}]');
update public.distances set mode = 'total', total = 300 where round_id = pg_temp.id('XT') and position_key = '1';
update public.distances set mode = 'total' where round_id = pg_temp.id('XT') and position_key = '2';
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('S')::text, true);

-- GはフィールドのMarkedの50mと、Unmarkedの未定の距離を持つ。
select is(
  pg_temp.rx(array[pg_temp.id('Y'), pg_temp.id('G')]) -> 'items',
  jsonb_build_array(
    jsonb_build_object(
      'name', '大会,"午後"', 'roundDate', '2026-07-20', 'format', 'outdoor', 'bowType', 'compound', 'category', 'match', 'weather', 'snow', 'wind', 'strong',
      'mode', 'target', 'arrowCount', null,
      'distances', jsonb_build_array(
        jsonb_build_object('number', 1, 'isMarked', true, 'distance', 70, 'arrowsPerEnd', 3, 'totalEnds', 12, 'targetFaceId', pg_temp.face('122'),
          'mode', 'shots', 'total', null,
          'shots', '[
            {"endNumber": 2, "shotNumber": 1, "scoreStr": "10", "scoreInt": 10, "shooterNumber": 1, "shooterName": "Saki"},
            {"endNumber": 2, "shotNumber": 3, "scoreStr": "X", "scoreInt": 10, "shooterNumber": 2, "shooterName": "Nao"},
            {"endNumber": 10, "shotNumber": 1, "scoreStr": "9", "scoreInt": 9, "shooterNumber": 3, "shooterName": null},
            {"endNumber": 10, "shotNumber": 3, "scoreStr": "M", "scoreInt": 0, "shooterNumber": 1, "shooterName": "Saki"}
          ]'::jsonb),
        jsonb_build_object('number', 2, 'isMarked', true, 'distance', 30, 'arrowsPerEnd', 3, 'totalEnds', 12, 'targetFaceId', pg_temp.face('80'), 'mode', 'shots', 'total', null, 'shots', '[]'::jsonb)
      )
    ),
    jsonb_build_object(
      'name', 'G', 'roundDate', '2026-09-09', 'format', 'field', 'bowType', 'barebow', 'category', 'practice', 'weather', null, 'wind', 'weak',
      'mode', 'target', 'arrowCount', null,
      'distances', jsonb_build_array(
        jsonb_build_object('number', 1, 'isMarked', true, 'distance', 50, 'arrowsPerEnd', 3, 'totalEnds', 12, 'targetFaceId', pg_temp.face('field'), 'mode', 'shots', 'total', null, 'shots', '[]'::jsonb),
        jsonb_build_object('number', 2, 'isMarked', false, 'distance', null, 'arrowsPerEnd', 3, 'totalEnds', 12, 'targetFaceId', pg_temp.face('field'), 'mode', 'shots', 'total', null, 'shots', '[]'::jsonb)
      )
    )
  ),
  'ラウンドの項目は、区分・天気・風を含む属性（未設定の天気と風はnull）と、有効な距離を射つ順に1からの番号とMarkedで持ち、有効な矢をエンドとマス番号の順に返して、矢のない距離は空の矢にする'
);

select is(
  (select jsonb_agg(jsonb_build_object('name', i.v -> 'name', 'mode', i.v -> 'mode', 'arrowCount', i.v -> 'arrowCount',
      'distances', (select coalesce(jsonb_agg(jsonb_build_object('mode', d.v -> 'mode', 'total', d.v -> 'total', 'shots', d.v -> 'shots') order by d.n), '[]'::jsonb)
        from jsonb_array_elements(i.v -> 'distances') with ordinality as d(v, n)))
    order by i.n)
   from jsonb_array_elements(pg_temp.rx(array[pg_temp.id('XB1'), pg_temp.id('XT')]) -> 'items') with ordinality as i(v, n)),
  '[
    {"name": "XB1", "mode": "blank_bale", "arrowCount": 120, "distances": []},
    {"name": "XT", "mode": "target", "arrowCount": null, "distances": [
      {"mode": "total", "total": 300, "shots": []},
      {"mode": "total", "total": null, "shots": []}
    ]}
  ]'::jsonb,
  '近射の項目は種類と射数を持ち、距離を持たない。小計入力の距離の項目は入力方式と小計(未入力はnull)を持ち、矢を持たない'
);

select is(
  pg_temp.rx(array[pg_temp.id('Z')]) -> 'items',
  jsonb_build_array(jsonb_build_object('name', 'Z', 'roundDate', '2026-07-19', 'format', 'outdoor', 'bowType', 'recurve', 'category', 'practice', 'weather', null, 'wind', null, 'mode', 'target', 'arrowCount', null, 'distances', '[]'::jsonb)),
  '距離のないラウンドは、空の距離の項目になる'
);


select is(
  pg_temp.arrow_shooters(pg_temp.rx(array[pg_temp.id('Y'), pg_temp.id('W')])),
  array[
    '大会,"午後"#1 2-1 1 Saki', '大会,"午後"#1 2-3 2 Nao', '大会,"午後"#1 10-1 3 (null)', '大会,"午後"#1 10-3 1 Saki',
    'W#1 1-1 1 Oka', 'W#1 1-2 1 Oka', 'W#1 1-3 1 Oka', 'W#1 1-4 1 Oka', 'W#1 1-5 1 Oka', 'W#1 1-6 1 Oka',
    'W#2 1-1 1 Oka', 'W#2 1-2 1 Oka', 'W#3 1-1 1 Oka'
  ],
  'ラウンド単位の矢は射手の番号と名前を矢ごとに持ち、持ち主の無い番号の名前はnullで、ラウンドをまたいで名前が混ざらない'
);

select * from finish();
rollback;
