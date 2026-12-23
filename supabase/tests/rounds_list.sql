-- 履歴の取得の関数rounds_listの振る舞いを確認する。
--   - 返す項目、合計点、距離ごとの小計
--   - 並び（日付の向き × 得点の向き、同値の並び）と絞り込み（種別、弓種、期間、距離の構成）
--   - ページの切り出し（続きの位置after、全ページの連結）と、ページの間の変更
--   - 所有者の判定（owned）、所有者の名前（owner_names）、所有者の指定（p_owner_ids）の受け渡し
--   - 続きの位置に読めないラウンドの値を渡しても、読めるラウンドだけを返すこと
--   - 近射と小計入力の距離（種類と射数、小計入力の距離の小計、得点順で近射が末尾、距離の構成の指定に近射が一致しないこと）
-- 返す行の範囲（完了・無効でない・読める・所有者の指定）はhistory_rounds.sqlとhistory_read_visibility.sqlで、関数の実行権限（anon、authenticated）はrls_matrix.sqlの関数表で固定している。

begin;

select plan(60);

create temp table rl_id (alias text primary key, id uuid not null);
insert into rl_id (alias, id) values
  ('E', 'c0000000-0000-0000-0000-000000000001'),
  ('N', 'c0000000-0000-0000-0000-000000000002'),
  ('U', 'c0000000-0000-0000-0000-000000000003'),
  ('A', 'c0000000-0000-0000-0000-000000000101'),
  ('B', 'c0000000-0000-0000-0000-000000000102'),
  ('C', 'c0000000-0000-0000-0000-000000000103'),
  ('D', 'c0000000-0000-0000-0000-000000000104'),
  ('F', 'c0000000-0000-0000-0000-000000000106'),
  ('G', 'c0000000-0000-0000-0000-000000000107'),
  ('H', 'c0000000-0000-0000-0000-000000000108'),
  ('I', 'c0000000-0000-0000-0000-000000000109'),
  ('J', 'c0000000-0000-0000-0000-00000000010a'),
  ('Z', 'c0000000-0000-0000-0000-000000000113'),
  ('Q', 'c0000000-0000-0000-0000-000000000121'),
  ('R', 'c0000000-0000-0000-0000-000000000122'),
  ('S', 'c0000000-0000-0000-0000-000000000123'),
  ('V', 'c0000000-0000-0000-0000-000000000130'),
  ('M1', 'c0000000-0000-0000-0000-000000000132'),
  ('M2', 'c0000000-0000-0000-0000-000000000133'),
  ('M3', 'c0000000-0000-0000-0000-000000000134'),
  ('M4', 'c0000000-0000-0000-0000-000000000135'),
  ('M5', 'c0000000-0000-0000-0000-000000000136'),
  ('M6', 'c0000000-0000-0000-0000-000000000137'),
  ('M7', 'c0000000-0000-0000-0000-000000000138'),
  ('M8', 'c0000000-0000-0000-0000-000000000139'),
  ('M9', 'c0000000-0000-0000-0000-00000000013a'),
  ('M10', 'c0000000-0000-0000-0000-00000000013b'),
  ('M11', 'c0000000-0000-0000-0000-00000000013c'),
  ('M15', 'c0000000-0000-0000-0000-000000000140');

grant select on rl_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from rl_id where alias = p_alias $$;

-- 実際にある形の完了のラウンドを作る。屋外は各距離12エンド×3射、インドアは10エンド×3射で、全距離で同じ形にする。
-- 合計点は、10点の矢を並べ、端数の1本と残りの0点で作る（矢の点そのものは検証の対象ではない）。
create function pg_temp.mk(
  p_alias text, p_owner text, p_date date, p_format text, p_bow_type text, p_created timestamptz, p_total int
) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_ends int := case p_format when 'outdoor' then 12 else 10 end;
  v_shots_per_distance int := v_ends * 3;
  v_distance uuid;
  v_n int;
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status)
  values (v_round, p_alias, p_date, p_created, p_format, p_bow_type, 'completed');
  insert into public.round_owners (round_id, user_id, shooter_number) values (v_round, pg_temp.id(p_owner), 1);
  for v_n in 1..2 loop
    v_distance := gen_random_uuid();
    insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values (v_distance, v_round, v_n::text, 30 * v_n, v_ends, 3, 'a1000000-0000-0000-0000-000000000001');
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    select v_round, v_distance, (i - 1) / 3 + 1, (i - 1) % 3 + 1, 1,
      case s when 10 then 'X' when 0 then 'M' else s::text end, s
    from generate_series(1, v_shots_per_distance) as i,
      lateral (select case
        when (v_n - 1) * v_shots_per_distance + i <= p_total / 10 then 10
        when (v_n - 1) * v_shots_per_distance + i = p_total / 10 + 1 then p_total % 10
        else 0 end as s) as score;
  end loop;
end;
$$;

-- 基準と向きの組（基準はdateかscore、向きはascかdesc、両方nullは日付の降順）を、日付の向きと得点の向きの2引数に写す。
-- 基準がscoreなら日付は降順・得点は向き、それ以外は日付は向き・得点は指定なしにする。
create function pg_temp.date_direction(p_sort_key text, p_sort_direction text) returns text
language sql immutable
as $$ select case when p_sort_key = 'score' then 'desc' when p_sort_direction = 'asc' then 'asc' else 'desc' end $$;

create function pg_temp.score_direction(p_sort_key text, p_sort_direction text) returns text
language sql immutable
as $$ select case when p_sort_key = 'score' then case when p_sort_direction = 'asc' then 'asc' else 'desc' end end $$;

-- 全ての利用者（rl_idの全ID。利用者でないIDは一致しない）を所有者に指定し、利用者で絞り込まない。
create function pg_temp.everyone() returns uuid[]
language sql stable
as $$ select array_agg(id) from rl_id $$;

-- 期間（p_from、p_to）、距離の構成（p_distances）は任意で、指定しなければ絞り込まない。所有者は全員を指定する。
create function pg_temp.list(
  p_sort_key text, p_sort_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit int,
  p_from date default null, p_to date default null, p_distances jsonb default null,
  p_category text default null, p_weather text default null, p_wind text default null
) returns jsonb
language sql stable
as $$ select public.rounds_list(pg_temp.everyone(), pg_temp.date_direction(p_sort_key, p_sort_direction), pg_temp.score_direction(p_sort_key, p_sort_direction), p_format, p_bow_type, p_after, p_limit, p_from, p_to, p_distances, p_category, p_weather, p_wind) $$;

-- 返した行の別名を、別名の順に並べる（並びを確かめない絞り込みの検証用）。
create function pg_temp.sorted_ids(p_page jsonb) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias, ',' order by i.alias), '')
  from jsonb_array_elements(p_page -> 'rounds') as e(r)
  join rl_id i on i.id = (e.r ->> 'id')::uuid
$$;

-- ラウンドの並びの値で作った続きの位置（サーバーが返すafterと同じ形）。読めないラウンドの値も作れるよう、持ち主の権限で読む。
create function pg_temp.cursor(p_alias text, p_sort_key text default null, p_sort_direction text default null) returns jsonb
language sql stable security definer
as $$
  select jsonb_build_object(
    'v1', case when s.dir is not null then t.total * s.dir else (r.date - date '2000-01-01') * d.dir end,
    'v2', case when s.dir is not null then (r.date - date '2000-01-01') * d.dir else 0 end,
    'created_at', r.created_at,
    'id', r.id)
  from public.rounds r
  cross join (select case pg_temp.date_direction(p_sort_key, p_sort_direction) when 'asc' then 1 else -1 end as dir) d
  cross join (select case pg_temp.score_direction(p_sort_key, p_sort_direction) when 'asc' then 1 when 'desc' then -1 end as dir) s
  cross join lateral (
    select coalesce(sum(sh.score_int), 0) as total
    from public.distances ds join public.shots sh on sh.distance_id = ds.id
    where ds.round_id = r.id and ds.disabled_at is null
  ) t
  where r.id = (select id from rl_id where alias = p_alias)
$$;

-- 返した行の別名を、返した順に並べる。
create function pg_temp.ids(p_page jsonb) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias, ',' order by e.ord), '')
  from jsonb_array_elements(p_page -> 'rounds') with ordinality as e(r, ord)
  join rl_id i on i.id = (e.r ->> 'id')::uuid
$$;

create function pg_temp.totals(p_page jsonb) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias || ':' || (e.r ->> 'total'), ',' order by i.alias), '')
  from jsonb_array_elements(p_page -> 'rounds') as e(r)
  join rl_id i on i.id = (e.r ->> 'id')::uuid
$$;

-- 1件の距離ごとの小計の一覧（返した順）。ラウンドの別名で選ぶ。
create function pg_temp.ds(p_page jsonb, p_alias text) returns jsonb
language sql stable
as $$
  select e.r -> 'distances'
  from jsonb_array_elements(p_page -> 'rounds') as e(r)
  where (e.r ->> 'id')::uuid = pg_temp.id(p_alias)
$$;

-- 行数と続きの有無（afterがあるか）。
create function pg_temp.shape(p_page jsonb) returns text
language sql stable
as $$ select jsonb_array_length(p_page -> 'rounds') || ':' || (jsonb_typeof(p_page -> 'after') = 'object') $$;

-- 日付の向きと得点の向きを指定し、返したafterで全ページをたどり、返した順に連結する。件数はp_sizesを順に使う（ページごとに違う）。
create function pg_temp.walk(p_date_direction text, p_score_direction text, p_sizes int[]) returns text
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids text := '';
  v_n int := 0;
  v_pages text;
begin
  loop
    v_page := public.rounds_list(pg_temp.everyone(), p_date_direction, p_score_direction, null, null, v_after, p_sizes[v_n % cardinality(p_sizes) + 1], null, null, null);
    v_pages := pg_temp.ids(v_page);
    v_ids := v_ids || case when v_ids = '' or v_pages = '' then '' else ',' end || v_pages;
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
    v_n := v_n + 1;
    exit when v_n > 50;
  end loop;
  return v_ids;
end;
$$;

-- 距離の行を指定して、利用者Vが所有者の屋外・リカーブの完了のラウンドを作る（距離の構成の検証用）。実施日の9時に作り、矢は置かない。
-- p_rows は距離の行の配列で、項目は k=position_key、d=距離、e=総エンド数、a=射数/エンド、
-- f=的のID（省略時は屋外122cmの公式の的）、m=距離が判明しているか（省略時は真）、x=無効にした行か、i=行のID（省略時は無作為）。
-- 行は配列の順に挿入する（挿入順と position_key の順が違う入力を作るため）。
create function pg_temp.mkd(p_alias text, p_date date, p_rows jsonb) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_created timestamptz := (p_date + time '09:00') at time zone 'UTC';
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status)
  values (v_round, p_alias, p_date, v_created, 'outdoor', 'recurve', 'completed');
  insert into public.round_owners (round_id, user_id, shooter_number) values (v_round, pg_temp.id('V'), 1);
  insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at)
  select coalesce((e.v ->> 'i')::uuid, gen_random_uuid()), v_round, e.v ->> 'k', (e.v ->> 'd')::int, (e.v ->> 'e')::int, (e.v ->> 'a')::int,
    coalesce((e.v ->> 'f')::uuid, 'a1000000-0000-0000-0000-000000000001'::uuid), coalesce((e.v ->> 'm')::boolean, true),
    case when (e.v ->> 'x')::boolean then v_created end
  from jsonb_array_elements(p_rows) with ordinality as e(v, ord)
  order by e.ord;
end;
$$;

insert into auth.users (id) values (pg_temp.id('E')), (pg_temp.id('N')), (pg_temp.id('U')), (pg_temp.id('V'));

-- Fixture: 本人Eが見える完了のラウンド9件。
--   実施日と合計点が同じ組（A/H、B/C/D）と、合計点が同じで実施日が違う組（B/C/D/I）を含む。
--   CとDは実施日・合計点・作成時刻まで同じで、IDだけが違う（値そのものが同値の並びの検証対象）。
select pg_temp.mk('A', 'E', '2026-09-10', 'outdoor', 'recurve', '2026-09-10 09:00+00', 540);
select pg_temp.mk('H', 'E', '2026-09-10', 'indoor',  'barebow', '2026-09-10 12:00+00', 540);
select pg_temp.mk('B', 'E', '2026-09-12', 'indoor',  'compound', '2026-09-12 09:00+00', 580);
select pg_temp.mk('C', 'E', '2026-09-12', 'outdoor', 'barebow', '2026-09-12 10:00+00', 580);
select pg_temp.mk('D', 'E', '2026-09-12', 'outdoor', 'recurve', '2026-09-12 10:00+00', 580);
select pg_temp.mk('I', 'E', '2026-09-13', 'outdoor', 'recurve', '2026-09-13 09:00+00', 580);
select pg_temp.mk('F', 'E', '2026-09-14', 'indoor',  'recurve', '2026-09-14 09:00+00', 450);
select pg_temp.mk('G', 'E', '2026-09-14', 'outdoor', 'compound', '2026-09-14 08:00+00', 597);
-- 区分・天気・風の絞り込みの検証用に、3つがそれぞれ1つだけ違う組を作る。それ以外のラウンドは、練習・天気なし・風なしである。
--   A: 試合・晴・弱  H: 試合・晴・無  B: 試合・雨・弱  C: 練習・晴・弱  D: 試合・天気なし・風なし  I: 練習・天気なし・風なし（既定）
update public.rounds set category = 'match', weather = 'sunny', wind = 'weak' where id = pg_temp.id('A');
update public.rounds set category = 'match', weather = 'sunny', wind = 'calm' where id = pg_temp.id('H');
update public.rounds set category = 'match', weather = 'rain', wind = 'weak' where id = pg_temp.id('B');
update public.rounds set category = 'practice', weather = 'sunny', wind = 'weak' where id = pg_temp.id('C');
update public.rounds set category = 'match' where id = pg_temp.id('D');
-- Eが番号を持たない所有者である、他人（N）が射手のラウンド。
select pg_temp.mk('Z', 'N', '2026-09-11', 'indoor',  'recurve', '2026-09-11 09:00+00', 400);
insert into public.round_owners (round_id, user_id) values (pg_temp.id('Z'), pg_temp.id('E'));
-- 合計点の検証用（Uだけが属する）。Q: 距離なし、R: 矢なし、S: 無効な距離を含む。
insert into public.rounds (id, name, date, format, bow_type, status) values
  (pg_temp.id('Q'), 'Q', '2026-09-01', 'outdoor', 'recurve', 'completed'),
  (pg_temp.id('R'), 'R', '2026-09-01', 'outdoor', 'recurve', 'completed');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('Q'), pg_temp.id('U'), 1),
  (pg_temp.id('R'), pg_temp.id('U'), 1);
insert into public.distances (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id('R'), '1', 70, 12, 3, 'a1000000-0000-0000-0000-000000000001');
select pg_temp.mk('S', 'U', '2026-09-02', 'outdoor', 'recurve', '2026-09-02 09:00+00', 300);
-- Sに、無効な距離（矢は10点）を足す。
with disabled_distance as (
  insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, disabled_at)
  values ('c0000000-0000-0000-0000-0000000001d1', pg_temp.id('S'), '3', 90, 12, 3, 'a1000000-0000-0000-0000-000000000001', now())
  returning id
)
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
select pg_temp.id('S'), id, (i - 1) / 3 + 1, (i - 1) % 3 + 1, 1, 'X', 10 from disabled_distance, generate_series(1, 36) as i;

-- Fixture（距離の構成）: 利用者Vが所有者の完了のラウンド。
--   実施日は全ラウンドで違う値にして、既定の並び（実施日の新しい順）を一意にする。
--   M1〜M15は屋外6エンド×6射（M6だけ12エンド×3射）で、距離の行の構成だけが違う。
--   M1: 50m→30m  M2: 30m→50m  M3: 70m  M4: 70m→70m  M5: 50m（的は屋外80cm）  M6: 50m 12×3
--   M7: 50m + 無効な30m  M8: 距離なし  M9: 50m + 距離未確定の行  M10: 距離未確定の行だけ（距離50が入っている）
--   M11: position_key の順は30m→50mだが、50mを先に挿入  M15: position_key が同じ2行（30mのIDが小さい）で、50mを先に挿入
select pg_temp.mkd('M1', '2026-10-01', '[{"k":"1","d":50,"e":6,"a":6},{"k":"2","d":30,"e":6,"a":6}]');
select pg_temp.mkd('M2', '2026-10-02', '[{"k":"1","d":30,"e":6,"a":6},{"k":"2","d":50,"e":6,"a":6}]');
select pg_temp.mkd('M3', '2026-10-03', '[{"k":"1","d":70,"e":6,"a":6}]');
select pg_temp.mkd('M4', '2026-10-04', '[{"k":"1","d":70,"e":6,"a":6},{"k":"2","d":70,"e":6,"a":6}]');
select pg_temp.mkd('M5', '2026-10-05', '[{"k":"1","d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000002"}]');
select pg_temp.mkd('M6', '2026-10-06', '[{"k":"1","d":50,"e":12,"a":3}]');
select pg_temp.mkd('M7', '2026-10-07', '[{"k":"1","d":50,"e":6,"a":6},{"k":"2","d":30,"e":6,"a":6,"x":true}]');
select pg_temp.mkd('M8', '2026-10-08', '[]');
select pg_temp.mkd('M9', '2026-10-09', '[{"k":"1","d":50,"e":6,"a":6},{"k":"2","d":null,"e":6,"a":6,"m":false}]');
select pg_temp.mkd('M10', '2026-10-10', '[{"k":"1","d":50,"e":6,"a":6,"m":false}]');
select pg_temp.mkd('M11', '2026-10-11', '[{"k":"2","d":50,"e":6,"a":6},{"k":"1","d":30,"e":6,"a":6}]');
select pg_temp.mkd('M15', '2026-10-15', '[{"k":"1","d":50,"e":6,"a":6,"i":"c0000000-0000-0000-0000-0000000001b2"},{"k":"1","d":30,"e":6,"a":6,"i":"c0000000-0000-0000-0000-0000000001b1"}]');

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 返す項目・合計点
-- ============================================================

-- 画面が写す項目(id・name・date・format・bow_type・total・mode・arrow_count)が、キーの名前も値も画面の契約どおりに返る。距離ごとの小計・owned・owner_namesは別の検証が持つ。
select is(
  (select e.r - 'distances' - 'owned' - 'owner_names'
   from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r)
   where (e.r ->> 'id')::uuid = pg_temp.id('A')),
  jsonb_build_object('id', pg_temp.id('A'), 'name', 'A', 'date', '2026-09-10', 'format', 'outdoor', 'bow_type', 'recurve', 'total', 540,
    'mode', 'target', 'arrow_count', null, 'category', 'match', 'weather', 'sunny', 'wind', 'weak'),
  '1件は、ラウンドのID・名前・実施日・種別・弓種・合計点・種類・射数（通常のラウンドは種類target、射数null）・区分・天気・風を画面が読む名前で持つ'
);

select is(
  (select e.r - 'distances' - 'owned' - 'owner_names'
   from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r)
   where (e.r ->> 'id')::uuid = pg_temp.id('I')),
  jsonb_build_object('id', pg_temp.id('I'), 'name', 'I', 'date', '2026-09-13', 'format', 'outdoor', 'bow_type', 'recurve', 'total', 580,
    'mode', 'target', 'arrow_count', null, 'category', 'practice', 'weather', null, 'wind', null),
  '区分・天気・風を設定していないラウンドは、区分が練習で、天気と風はキーを持ったままnullである'
);

select is(
  (select jsonb_build_array(e.r -> 'format', e.r -> 'bow_type', e.r -> 'distances')
   from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r)
   where (e.r ->> 'id')::uuid = pg_temp.id('B')),
  '["indoor", "compound", [{"distance": 30, "is_marked": true, "total": 300}, {"distance": 60, "is_marked": true, "total": 280}]]'::jsonb,
  '1件は、ラウンドの種別・弓種と、距離ごとの小計（距離、無印か、小計。屋内10エンド×3射の2距離で、最初の距離から順に矢を置いた値）を持つ'
);

select is(
  (select string_agg(r.alias, ',' order by r.alias)
   from (
     select i.alias,
       (select sum((d ->> 'total')::bigint) from jsonb_array_elements(e.r -> 'distances') as d) as sum_total,
       (e.r ->> 'total')::bigint as total
     from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r)
     join rl_id i on i.id = (e.r ->> 'id')::uuid
   ) as r
   where r.sum_total is distinct from r.total),
  null,
  '全ラウンドで、距離ごとの小計の和が合計点と一致する'
);

select is(
  pg_temp.totals(pg_temp.list(null, null, null, null, null, 100)),
  'A:540,B:580,C:580,D:580,F:450,G:597,H:540,I:580,Z:400',
  '合計点は、矢の点（score_int）の和である'
);

reset role;
select set_config('request.jwt.claim.sub', pg_temp.id('U')::text, true);
set local role authenticated;

select is(
  pg_temp.totals(pg_temp.list(null, null, null, null, null, 100)),
  'Q:0,R:0,S:300',
  '距離が0件・矢が0件のラウンドの合計点は0で、無効な距離の矢を合計に含めない'
);

select is(
  jsonb_build_array(
    pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'Q'),
    pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'R')
  ),
  '[[], [{"distance": 70, "is_marked": true, "total": 0}]]'::jsonb,
  '距離が0件のラウンドの distances は空配列で、矢のない距離の小計は0である'
);

select is(
  pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'S'),
  '[{"distance": 30, "is_marked": true, "total": 300}, {"distance": 60, "is_marked": true, "total": 0}]'::jsonb,
  '無効な距離を distances に含めない'
);

select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 並び
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100)),
  'F,G,I,C,D,B,Z,H,A',
  '既定の並びは日付の降順で、同じ日付は作成時刻の新しい順、それも同じ（CとD）ならIDの昇順である（番号を持たない所有者のラウンドZを含む）'
);

select is(
  pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100)),
  'H,A,Z,C,D,B,I,F,G',
  '日付の昇順でも、同じ日付は作成時刻の新しい順、それも同じ（CとD）ならIDの昇順である'
);

select is(
  pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)),
  'G,I,C,D,B,H,A,F,Z',
  '得点の降順で、同じ得点は実施日の新しい順、作成時刻の新しい順、IDの昇順である'
);

select is(
  pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100)),
  'Z,F,H,A,I,C,D,B,G',
  '得点の昇順でも、同じ得点は向きによらず実施日の新しい順、作成時刻の新しい順、IDの昇順である'
);

-- ============================================================
-- 絞り込み
-- ============================================================

select is(
  array[
    pg_temp.ids(pg_temp.list(null, null, 'indoor', null, null, 100)),
    pg_temp.ids(pg_temp.list(null, null, null, 'compound', null, 100))
  ],
  array['F,B,Z,H', 'G,B'],
  '種別だけ、弓種だけで絞り込める'
);

select is(
  array[
    pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_category => 'match')),
    pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_category => 'practice'))
  ],
  array['A,B,D,H', 'C,F,G,I,Z'],
  '区分で絞り込むと、一致するラウンドだけを返し、試合と練習の結果は重ならず、合わせると全件になる'
);

select is(
  pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_weather => 'sunny')),
  'A,C,H',
  '天気で絞り込むと、その天気のラウンドだけを返し、天気が未設定のラウンドを返さない'
);

select is(
  pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_wind => 'weak')),
  'A,B,C',
  '風で絞り込むと、その風のラウンドだけを返し、風が未設定のラウンドと、天気だけが一致するラウンドを返さない'
);

select is(
  pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_category => 'match', p_weather => 'sunny', p_wind => 'weak')),
  'A',
  '区分・天気・風を全て指定すると、3つ全てに一致するラウンドだけを返し、2つだけ一致するラウンドを返さない'
);

select is(
  array[
    pg_temp.sorted_ids(public.rounds_list(pg_temp.everyone(), 'desc', null, null, null, null, 100, null, null, null)),
    pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100))
  ],
  array['A,B,C,D,F,G,H,I,Z', 'A,B,C,D,F,G,H,I,Z'],
  '区分・天気・風を送らない呼び出しと、3つをnullで送る呼び出しは、どちらも絞り込まず、区分・天気・風の違うラウンドを全て返す'
);

select is(
  pg_temp.sorted_ids(pg_temp.list(null, null, null, null, null, 100, p_weather => 'foo')),
  '',
  '語彙に無い値で絞り込んでも、エラーにならず、どのラウンドも返さない'
);

select is(
  pg_temp.list(null, null, 'field', 'compound', null, 10),
  '{"after": null, "rounds": []}'::jsonb,
  '一致するラウンドがなければ、空の配列と続きなしを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, '2026-09-12')),
  'F,G,I,C,D,B',
  '開始日だけを指定すると、実施日が開始日以後（当日を含む）のラウンドだけを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, '2026-09-12')),
  'C,D,B,Z,H,A',
  '終了日だけを指定すると、実施日が終了日以前（当日を含む）のラウンドだけを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, '2026-09-11', '2026-09-13')),
  'I,C,D,B,Z',
  '開始日と終了日の両方を指定すると、両端の当日を含む期間のラウンドだけを返す'
);

-- ============================================================
-- ページの切り出し
-- ============================================================

select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 8)), '8:true', '全件より1件少ない件数（M=N+1）では、続きありにする');
select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 9)), '9:false', '全件と同じ件数（M=N）では、続きなしにする');

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 3)),
  'F,G,I',
  '先頭のページ（起点なし）は、並びの先頭から返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.list(null, null, null, null, null, 3) -> 'after', 3)),
  'C,D,B',
  '返したafterを送り返すと、そのページの最後の行より後を返す'
);

select is(pg_temp.walk('desc', null, array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'desc', null, null, null, 100)), '日付の降順: ページごとに件数が違っても、全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('asc', null, array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100)), '日付の昇順: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('desc', 'desc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)), '得点の降順: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('desc', 'asc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100)), '得点の昇順: 全ページの連結が1回の取得と一致し、同じ並びの値を持つCとDがページの境界で分かれても重複も抜けもない');

-- 得点の向きがあるとき、同じ得点の並びは日付の向きに従う。CとDは件数2のページの境界で分かれる。
select is(pg_temp.walk('asc', 'desc', array[2]), 'G,C,D,B,I,H,A,F,Z', '得点の降順・日付の昇順: 同じ得点は実施日の古い順で、件数2の全ページの連結もその順である');
select is(pg_temp.walk('asc', 'asc', array[2]), 'Z,F,H,A,C,D,B,I,G', '得点の昇順・日付の昇順: 同じ得点は実施日の古い順で、件数2の全ページの連結もその順である');

select is(
  pg_temp.ids(pg_temp.list(null, null, 'outdoor', null, pg_temp.cursor('F'), 10)),
  'G,I,C,D,A',
  '続きの位置の行が絞り込みの外（屋内のF）でも、その値より後の一致する行を返す'
);

-- ============================================================
-- ページの間の変更
-- ============================================================
-- この節の変更（F・Iの削除、Jの追加、Cの実施日）は戻さない。後の節は利用者E以外のラウンドだけを使う。

create temp table rl_after as select pg_temp.list(null, null, null, null, null, 3) -> 'after' as after;
grant select on rl_after to authenticated;

reset role;
-- 先頭のページにいたFが削除され、起点（I）より前に新しいラウンドJが完了した。
update public.rounds set disabled_at = now() where id = pg_temp.id('F');
select pg_temp.mk('J', 'E', '2026-09-20', 'outdoor', 'recurve', '2026-09-20 09:00+00', 500);
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from rl_after), 3)),
  'C,D,B',
  '続きの位置より前のラウンドの削除・完了があっても、次のページに重複も抜けも出ない'
);

reset role;
update public.rounds set disabled_at = now() where id = pg_temp.id('I');
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from rl_after), 3)),
  'C,D,B',
  '続きの位置の行（I）自身が削除されても、その値より後を返す'
);

reset role;
update public.rounds set date = '2026-09-01' where id = pg_temp.id('C');
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from rl_after), 3)),
  'D,B,Z',
  '読み進める間に行の並びの値が変わっても、続きの位置の値より後の行を、抜けなく返す（Cは実施日が変わり、後ろへ移る）'
);

-- ============================================================
-- 距離の構成（利用者V）
--   p_distances は射つ順の行の配列 [{distance, target_face_id}]。画面は的を指定しない行の target_face_id を null で送る。
--   無効でない距離を (position_key, id) の順に並べた行が、指定と同じ個数で、先頭から順に各行が一致するラウンドだけを返す。
-- ============================================================

reset role;
select set_config('request.jwt.claim.sub', pg_temp.id('V')::text, true);
set local role authenticated;

-- 距離の構成だけを指定して、返した別名を並べる。
create function pg_temp.byd(p_distances text) returns text
language sql stable
as $$ select pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, p_distances::jsonb)) $$;

select is(
  jsonb_build_array(
    pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'M11'),
    pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'M15')
  ),
  '[[{"distance": 30, "is_marked": true, "total": 0}, {"distance": 50, "is_marked": true, "total": 0}], [{"distance": 30, "is_marked": true, "total": 0}, {"distance": 50, "is_marked": true, "total": 0}]]'::jsonb,
  'distances は射つ順（position_key、同じならID）に並び、挿入順に依らない（M11は挿入が逆、M15はposition_keyが同じでIDの順）'
);

select is(
  pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'M9'),
  '[{"distance": 50, "is_marked": true, "total": 0}, {"distance": null, "is_marked": false, "total": 0}]'::jsonb,
  '距離が判明しない距離は、距離がnullで無印の小計として distances に含める'
);

select is(
  pg_temp.byd('[{"distance": 50}]'),
  'M7,M6,M5',
  '距離だけを指定した1行は、無効でない距離が50mの1行だけのラウンドを返し、2行以上のラウンド・距離のないラウンド・距離が未確定のラウンドを返さない'
);

select is(
  pg_temp.byd('[{"distance": 50}, {"distance": 30}]'),
  'M1',
  '射つ順が50m→30mの指定は、その順のラウンド（M1）だけを返し、30m→50mのラウンドと、無効な30mを持つラウンド（M7）を返さない'
);

select is(
  pg_temp.byd('[{"distance": 30}, {"distance": 50}]'),
  'M15,M11,M2',
  '射つ順が30m→50mの指定は、その順のラウンドだけを返し、挿入順でなく position_key と id の順で比べる（M11、M15）'
);

select is(
  pg_temp.byd('[{"distance": 70}]') || '|' || pg_temp.byd('[{"distance": 70}, {"distance": 70}]'),
  'M3|M4',
  '距離の行の個数が一致するラウンドだけを返す（70mの1行の指定はM3だけ、70mの2行の指定はM4だけ）'
);

select is(
  pg_temp.byd(format('[{"distance": 50, "target_face_id": "%s"}]', 'a1000000-0000-0000-0000-000000000002'))
    || '|' || pg_temp.byd(format('[{"distance": 50, "target_face_id": "%s"}]', 'a1000000-0000-0000-0000-000000000001')),
  'M5|M7,M6',
  '的を指定すると、距離が同じでも的が違う行は一致しない（80cmの的はM5だけ、122cmの的はM5を除く）'
);

select is(
  pg_temp.byd('[{"distance": 50, "target_face_id": null}]'),
  pg_temp.byd('[{"distance": 50}]'),
  '的がnullの指定は、的の鍵が無い指定と同じ結果で、的を比べない'
);

select is(
  pg_temp.byd(format('[{"distance": 50}, {"distance": 30, "target_face_id": "%s"}]', 'a1000000-0000-0000-0000-000000000001'))
    || '|' || pg_temp.byd(format('[{"distance": 50}, {"distance": 30, "target_face_id": "%s"}]', 'a1000000-0000-0000-0000-000000000002')),
  'M1|',
  '行ごとに指定する項目が違っても、各行は自分の指定した項目だけで比べる（2行目に的を指定し、一致すればM1、的が違えば除外）'
);

-- ============================================================
-- 仲間のラウンド、所有者の判定、所有者の名前、所有者の指定
-- ============================================================
-- 利用者MV（呼び出し元）、MM、MUは同じチーム。MA（名前あり）は別のチームで、下のラウンドOEの所有者である。MUはMVのチームのメンバーである。
--   OA: MVが所有者の完了。OB: MMだけが所有者の完了。OD: MMとMVが所有者の完了(MVは番号を持たない)。
--   OE: 所有者はMM、MV、MU、MAの順に加わる。加わった順は、利用者のIDの順とも名前の順とも違う。
--   OF: 所有者がMUだけの完了。

reset role;
insert into rl_id (alias, id)
select alias, ('c0000000-0000-0000-0000-' || lpad((900 + n)::text, 12, '0'))::uuid
from unnest(array['MV', 'MM', 'MA', 'MU', 'OA', 'OB', 'OD', 'OE', 'OF', 'OT']) with ordinality as a(alias, n);

insert into auth.users (id) select id from rl_id where alias in ('MV', 'MM', 'MA', 'MU');
update public.users set name = 'Viewer' where id = pg_temp.id('MV');
update public.users set name = 'Zed' where id = pg_temp.id('MM');
update public.users set name = 'Aoi' where id = pg_temp.id('MA');
update public.users set name = 'Uma' where id = pg_temp.id('MU');
insert into public.teams (id, name) values (pg_temp.id('OT'), 'Owned Team');
insert into public.team_members (team_id, user_id, role) values
  (pg_temp.id('OT'), pg_temp.id('MV'), 'admin'), (pg_temp.id('OT'), pg_temp.id('MM'), 'member'), (pg_temp.id('OT'), pg_temp.id('MU'), 'member');

select pg_temp.mk('OA', 'MV', '2026-08-06', 'outdoor', 'recurve', '2026-08-06 09:00+00', 300);
select pg_temp.mk('OB', 'MM', '2026-08-05', 'outdoor', 'recurve', '2026-08-05 09:00+00', 300);
select pg_temp.mk('OD', 'MM', '2026-08-03', 'outdoor', 'recurve', '2026-08-03 09:00+00', 300);
update public.round_owners set created_at = '2026-08-03 09:00+00' where round_id = pg_temp.id('OD') and user_id = pg_temp.id('MM');
insert into public.round_owners (round_id, user_id, created_at) values (pg_temp.id('OD'), pg_temp.id('MV'), '2026-08-03 09:01+00');
select pg_temp.mk('OF', 'MU', '2026-08-01', 'outdoor', 'recurve', '2026-08-01 09:00+00', 300);

-- OEは、所有者が加わった時刻を明示し、番号を持たない所有者だけにする。
insert into public.rounds (id, name, date, format, bow_type, status) values
  (pg_temp.id('OE'), 'OE', '2026-08-02', 'outdoor', 'recurve', 'completed');
insert into public.round_owners (round_id, user_id, created_at)
select pg_temp.id('OE'), pg_temp.id(v.usr), v.at::timestamptz
from (values ('MM', '2026-08-02 09:00+00'), ('MV', '2026-08-02 09:01+00'), ('MU', '2026-08-02 09:02+00'), ('MA', '2026-08-02 09:03+00')) as v (usr, at);

select set_config('request.jwt.claim.sub', pg_temp.id('MV')::text, true);
set local role authenticated;

create function pg_temp.owned_list(p_owner_ids uuid[]) returns jsonb
language sql stable
as $$ select public.rounds_list(p_owner_ids, 'desc', null, null, null, null, 100, null, null, null) $$;

-- 返した行の、指定した項目を「別名=値」で返した順に並べる。
create function pg_temp.field(p_page jsonb, p_key text) returns text[]
language sql stable
as $$
  select array_agg(i.alias || '=' || (e.r ->> p_key) order by e.ord)
  from jsonb_array_elements(p_page -> 'rounds') with ordinality as e(r, ord)
  join rl_id i on i.id = (e.r ->> 'id')::uuid
$$;

select is(
  pg_temp.field(pg_temp.owned_list(pg_temp.everyone()), 'owned'),
  array['OA=true', 'OB=false', 'OD=true', 'OE=true', 'OF=false'],
  'ownedは、番号の有無によらず自分が所有者なら真で、仲間だけが所有者なら偽である'
);

select is(
  pg_temp.field(pg_temp.owned_list(pg_temp.everyone()), 'owner_names'),
  array['OA=["Viewer"]', 'OB=["Zed"]', 'OD=["Zed", "Viewer"]', 'OE=["Zed", "Viewer", "Uma", "Aoi"]', 'OF=["Uma"]'],
  'owner_namesは所有者に加わった順の名前で、番号を持たない所有者も含む'
);

select is(
  pg_temp.ids(pg_temp.owned_list(array[pg_temp.id('MM')])),
  'OB,OD,OE',
  '所有者を指定すると、その利用者が所有者のラウンドだけを返す'
);

-- ============================================================
-- 続きの位置は読める範囲を広げない（持ち主の権限で読むため、関数の中の判定を確かめる）
-- ============================================================
-- SVは呼び出し元、SXは初めはどのチームも共にしない利用者。SXのラウンドは、実施日も合計点もSVの2件の間にある。
reset role;
insert into rl_id (alias, id) values
  ('SV', 'c0000000-0000-0000-0000-000000000161'),
  ('SX', 'c0000000-0000-0000-0000-000000000162'),
  ('SA', 'c0000000-0000-0000-0000-000000000163'),
  ('SZ', 'c0000000-0000-0000-0000-000000000164'),
  ('SB', 'c0000000-0000-0000-0000-000000000165'),
  ('ST', 'c0000000-0000-0000-0000-000000000166');
insert into auth.users (id) values (pg_temp.id('SV')), (pg_temp.id('SX'));
select pg_temp.mk('SA', 'SV', '2026-09-01', 'outdoor', 'recurve', '2026-09-01 09:00+00', 300);
select pg_temp.mk('SZ', 'SX', '2026-09-02', 'outdoor', 'recurve', '2026-09-02 09:00+00', 400);
select pg_temp.mk('SB', 'SV', '2026-09-03', 'outdoor', 'recurve', '2026-09-03 09:00+00', 500);
select set_config('request.jwt.claim.sub', pg_temp.id('SV')::text, true);
set local role authenticated;

-- 名前を決めていない唯一の所有者(SV)のラウンドは、空のowner_namesを持つ。
select is(
  pg_temp.field(pg_temp.owned_list(array[pg_temp.id('SV')]), 'owner_names'),
  array['SB=[]', 'SA=[]'],
  '名前を決めていない唯一の所有者の名前は、owner_namesに含めない'
);

create function pg_temp.scoped(p_date text, p_score text, p_after jsonb default null) returns jsonb
language sql stable
as $$ select public.rounds_list(pg_temp.everyone(), p_date, p_score, null, null, p_after, 10, null, null, null) $$;

select is(
  pg_temp.ids(pg_temp.scoped(v.d, v.s, pg_temp.cursor('SZ', case when v.s is null then 'date' else 'score' end, coalesce(v.s, v.d)))),
  v.expected,
  '読めないラウンドの値を続きの位置にしても、その位置より後の読めるラウンドだけを返す（日付の向き' || v.d || '、得点の向き' || coalesce(v.s, '指定なし') || '）'
)
from (values ('desc', null, 'SA'), ('asc', null, 'SB'), ('desc', 'desc', 'SA'), ('desc', 'asc', 'SB')) as v(d, s, expected);

reset role;
insert into public.teams (id, name) values (pg_temp.id('ST'), 'Scope Team');
insert into public.team_members (team_id, user_id, role)
values (pg_temp.id('ST'), pg_temp.id('SV'), 'admin'), (pg_temp.id('ST'), pg_temp.id('SX'), 'member');
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.scoped('desc', null)),
  'SB,SZ,SA',
  '前提: 同じラウンドは、読めるようになれば一覧に入る'
);

-- ============================================================
-- 近射と小計入力の距離（利用者W）
-- ============================================================
-- WA: 300点、WZ: 0点(矢は全てM)のラウンド。WT: 小計300の小計入力の距離70m、未入力の小計入力の距離60m、矢の和50の素点入力の距離50m(全て6エンド×6射)。
-- WB1・WB2: 射数120・30の近射で、実施日はWB2が新しい。0点のWZを入れるのは、近射が0点と区別して並ぶことを確かめるためである。
reset role;
insert into rl_id (alias, id) values
  ('W', 'c0000000-0000-0000-0000-000000000171'),
  ('WA', 'c0000000-0000-0000-0000-000000000172'),
  ('WZ', 'c0000000-0000-0000-0000-000000000173'),
  ('WT', 'c0000000-0000-0000-0000-000000000174'),
  ('WB1', 'c0000000-0000-0000-0000-000000000175'),
  ('WB2', 'c0000000-0000-0000-0000-000000000176');
insert into auth.users (id) values (pg_temp.id('W'));
select pg_temp.mk('WA', 'W', '2026-11-01', 'outdoor', 'recurve', '2026-11-01 09:00+00', 300);
select pg_temp.mk('WZ', 'W', '2026-11-02', 'outdoor', 'recurve', '2026-11-02 09:00+00', 0);
insert into public.rounds (id, name, date, created_at, format, bow_type, status, mode, arrow_count) values
  (pg_temp.id('WT'), 'WT', '2026-11-03', '2026-11-03 09:00+00', 'outdoor', 'recurve', 'completed', 'target', null),
  (pg_temp.id('WB1'), 'WB1', '2026-11-04', '2026-11-04 09:00+00', 'outdoor', 'recurve', 'completed', 'blank_bale', 120),
  (pg_temp.id('WB2'), 'WB2', '2026-11-05', '2026-11-05 09:00+00', 'outdoor', 'recurve', 'completed', 'blank_bale', 30);
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(a), pg_temp.id('W'), 1 from unnest(array['WT', 'WB1', 'WB2']) as a;
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, mode, total) values
  ('c0000000-0000-0000-0000-0000000001e1', pg_temp.id('WT'), '1', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'total', 300),
  ('c0000000-0000-0000-0000-0000000001e2', pg_temp.id('WT'), '2', 60, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'total', null),
  ('c0000000-0000-0000-0000-0000000001e3', pg_temp.id('WT'), '3', 50, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'shots', null);
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
select pg_temp.id('WT'), 'c0000000-0000-0000-0000-0000000001e3', 1, i, 1, 'X', 10 from generate_series(1, 5) as i;

select set_config('request.jwt.claim.sub', pg_temp.id('W')::text, true);
set local role authenticated;

select is(
  (select e.r - 'owned' - 'owner_names'
   from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r)
   where (e.r ->> 'id')::uuid = pg_temp.id('WB1')),
  jsonb_build_object('id', pg_temp.id('WB1'), 'name', 'WB1', 'date', '2026-11-04', 'format', 'outdoor', 'bow_type', 'recurve', 'total', 0,
    'mode', 'blank_bale', 'arrow_count', 120, 'distances', '[]'::jsonb, 'category', 'practice', 'weather', null, 'wind', null),
  '近射は、種類blank_bale・射数・合計点0・空の距離の一覧を返す'
);

select is(
  array[
    (select jsonb_agg(d -> 'total' order by o) from jsonb_array_elements(pg_temp.ds(pg_temp.list(null, null, null, null, null, 100), 'WT')) with ordinality as t(d, o)),
    (select e.r -> 'total' from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'rounds') as e(r) where (e.r ->> 'id')::uuid = pg_temp.id('WT'))
  ],
  array['[300, 0, 50]'::jsonb, '350'::jsonb],
  '距離の小計は、小計入力の距離は入力した小計、未入力の小計入力の距離は0、素点入力の距離は矢の和で、合計点はその和である'
);

select is(
  array[
    pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)),
    pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100))
  ],
  array['WT,WA,WZ,WB2,WB1', 'WZ,WA,WT,WB2,WB1'],
  '得点順では、向きによらず近射を0点を含む全ての得点のあるラウンドの後に並べ、近射どうしは実施日の新しい順である'
);

-- 件数を3、1の順にすると、近射の境目（WZとWB2の間）と近射どうしの間（WB2とWB1の間）でページが切れる。
select is(
  array[
    pg_temp.walk('desc', 'desc', array[3, 1]),
    pg_temp.walk('desc', 'asc', array[3, 1])
  ],
  array[
    pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)),
    pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100))
  ],
  '得点順で近射の境目と近射どうしの間でページが切れても、全ページの連結が1回の取得と一致する'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '[{"distance": 30}, {"distance": 60}]'::jsonb)),
  'WZ,WA',
  '距離の構成を指定すると、近射は一致しない'
);

select * from finish();

rollback;
