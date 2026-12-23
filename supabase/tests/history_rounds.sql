-- 履歴の読み取りの共通関数history_roundsの契約を確認する。
--   - 呼び出し元（auth.uid()）が読めるラウンド（自分か、同じチームの利用者が所有者）のうち、完了・無効でない・条件に一致する行だけを返す
--   - p_owner_idsは、配列の誰かが所有者のラウンドに絞り、読める範囲は広げない
-- 条件ごとの詳細な組合せ（境界、距離の構成の順など）は、この関数を通すrounds_list.sqlが担う。
-- authenticatedが直接呼べないこと（関数の実行権限）はrls_matrix.sqlの関数表で固定している。

begin;

select plan(6);

create temp table hr_id (alias text primary key, id uuid not null);
insert into hr_id (alias, id) values
  ('E', 'c1000000-0000-0000-0000-000000000001'),
  ('N', 'c1000000-0000-0000-0000-000000000002'),
  ('W', 'c1000000-0000-0000-0000-000000000003'),
  ('HA', 'c1000000-0000-0000-0000-000000000101'),
  ('HB', 'c1000000-0000-0000-0000-000000000102'),
  ('HP', 'c1000000-0000-0000-0000-000000000103'),
  ('HX', 'c1000000-0000-0000-0000-000000000104'),
  ('HN', 'c1000000-0000-0000-0000-000000000105'),
  ('HV', 'c1000000-0000-0000-0000-000000000106'),
  ('HW', 'c1000000-0000-0000-0000-000000000107'),
  ('HQ', 'c1000000-0000-0000-0000-000000000108'),
  ('HM', 'c1000000-0000-0000-0000-000000000109'),
  ('HR', 'c1000000-0000-0000-0000-000000000110');

grant select on hr_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from hr_id where alias = p_alias $$;

-- 実際にある形のラウンドを作る。p_rowsは距離の行の配列で、d=距離、e=総エンド数、a=射数/エンド、f=的のID。
-- 屋外は各距離6エンド×6射、インドアは10エンド×3射で、全距離で同じ形にする。矢は入れない（この関数は合計点を扱わない）。
create function pg_temp.mk(
  p_alias text, p_owner text, p_date date, p_format text, p_bow_type text, p_status text, p_rows jsonb, p_disabled boolean default false,
  p_category text default 'practice', p_weather text default null, p_wind text default null
) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_created timestamptz := (p_date + time '09:00') at time zone 'UTC';
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status, disabled_at, category, weather, wind)
  values (v_round, p_alias, p_date, v_created, p_format, p_bow_type, p_status, case when p_disabled then v_created end, p_category, p_weather, p_wind);
  insert into public.round_owners (round_id, user_id, shooter_number) values (v_round, pg_temp.id(p_owner), 1);
  insert into public.distances (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
  select v_round, e.ord::text, (e.v ->> 'd')::int, (e.v ->> 'e')::int, (e.v ->> 'a')::int, (e.v ->> 'f')::uuid
  from jsonb_array_elements(p_rows) with ordinality as e(v, ord);
end;
$$;

-- 条件を指定して呼び、返したラウンドの別名を、別名の順に並べる。同じラウンドを重ねて返すと、別名も重なる。
-- 所有者を省くと、全ての利用者（hr_idの全ID）を指定して、利用者で絞り込まない。
-- authenticatedは直接呼べないため、接続ロールのまま、利用者IDだけを切り替えて呼ぶ（持ち主の権限で動くため、判定は同じである）。
create function pg_temp.aliases(
  p_format text default null, p_bow_type text default null, p_from date default null, p_to date default null, p_distances jsonb default null,
  p_owner_ids uuid[] default null, p_category text default null, p_weather text default null, p_wind text default null
) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias, ',' order by i.alias), '')
  from public.history_rounds(p_format, p_bow_type, p_from, p_to, p_distances, coalesce(p_owner_ids, (select array_agg(id) from hr_id)), p_category, p_weather, p_wind) as r
  join hr_id i on i.id = r.id
$$;

insert into auth.users (id) values (pg_temp.id('E')), (pg_temp.id('N')), (pg_temp.id('W'));

-- Fixture: 本人Eが所有者の完了で無効でないラウンドは、番号を持つHA・HBと、番号を持たないHV。EとNは同じチームで、Wは別である。
--   HA: 屋外・リカーブ・50m→30m  HB: インドア・コンパウンド・18m  HV: インドア・リカーブ・18m（Nの完了。Eは番号を持たない所有者）
--   HN: Nだけが所有者の屋外・リカーブ・50mの完了。Eはチームを通して読める。
--   区分・天気・風の条件の確認用に、屋外・リカーブ・50mの完了3件が、3つのうち1つだけ違う（HM以外）。
--     HM: 試合・晴・弱  HA: 練習・晴・弱  HN: 試合・晴・無  HR（Eが所有者、読める）: 試合・雨・弱
--   HM: 番号を持つ所有者Wと、番号を持たない所有者Nの、屋外・リカーブ・50mの完了。EはNのチームを通して読める。
-- 返さない行: HP（Eの入力中）、HQ（Nの入力中）、HX（Eの削除済み）、HW（Wだけが所有者の屋外・ベアボウの完了。Eは読めない）。
select pg_temp.mk('HA', 'E', '2026-09-10', 'outdoor', 'recurve', 'completed',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"},{"d":30,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]',
  false, 'practice', 'sunny', 'weak');
select pg_temp.mk('HB', 'E', '2026-09-12', 'indoor', 'compound', 'completed',
  '[{"d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004"}]');
select pg_temp.mk('HP', 'E', '2026-09-13', 'outdoor', 'recurve', 'in_progress',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]');
select pg_temp.mk('HX', 'E', '2026-09-14', 'outdoor', 'recurve', 'completed',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]', true);
select pg_temp.mk('HN', 'N', '2026-09-15', 'outdoor', 'recurve', 'completed',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]', false, 'match', 'sunny', 'calm');
select pg_temp.mk('HV', 'N', '2026-09-11', 'indoor', 'recurve', 'completed',
  '[{"d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004"}]');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('HV'), pg_temp.id('E'));
select pg_temp.mk('HW', 'W', '2026-09-16', 'outdoor', 'barebow', 'completed',
  '[{"d":70,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"},{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]');
select pg_temp.mk('HQ', 'N', '2026-09-17', 'outdoor', 'recurve', 'in_progress',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]');
select pg_temp.mk('HM', 'W', '2026-09-17', 'outdoor', 'recurve', 'completed',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]', false, 'match', 'sunny', 'weak');
select pg_temp.mk('HR', 'E', '2026-09-18', 'outdoor', 'recurve', 'completed',
  '[{"d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000001"}]', false, 'match', 'rain', 'weak');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('HM'), pg_temp.id('N'));

insert into public.teams (id, name) values ('c1000000-0000-0000-0000-000000000201', 'History Team');
insert into public.team_members (team_id, user_id, role) values
  ('c1000000-0000-0000-0000-000000000201', pg_temp.id('E'), 'admin'),
  ('c1000000-0000-0000-0000-000000000201', pg_temp.id('N'), 'member');

select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

select is(
  pg_temp.aliases(),
  'HA,HB,HM,HN,HR,HV',
  '所有者に全員を指定し、ほかの条件を指定しないと、自分と仲間が所有者の完了で無効でないラウンドを返し、入力中・削除済み・読めないラウンドを返さない'
);

select is(
  pg_temp.aliases(p_owner_ids => array[pg_temp.id('N')]),
  'HM,HN,HV',
  '所有者を指定すると、番号の有無によらず、その利用者が所有者のラウンドだけを返す'
);

select is(
  pg_temp.aliases(p_owner_ids => array[pg_temp.id('E'), pg_temp.id('N')]),
  'HA,HB,HM,HN,HR,HV',
  '所有者を複数指定すると誰かが所有者のラウンドを返し、両方が所有者のラウンドは1件である'
);

select is(
  pg_temp.aliases(p_owner_ids => array[pg_temp.id('W')]),
  'HM',
  '読めないラウンドの所有者を指定しても、読めるラウンドだけを返す'
);

select is(
  pg_temp.aliases('outdoor', 'recurve', '2026-09-10', '2026-09-17', '[{"distance": 50}]', array[pg_temp.id('W')]),
  'HM',
  '種別・弓種・期間の始まりと終わり・距離の構成・所有者の6条件を全て渡すと、全てに一致するラウンドだけを返す'
);

select is(
  pg_temp.aliases(p_category => 'match', p_weather => 'sunny', p_wind => 'weak'),
  'HM',
  '区分・天気・風の3条件を渡すと、3つ全てに一致するラウンドだけを返し、1つだけ違うラウンドと、天気・風が未設定のラウンドを返さない'
);

select * from finish();

rollback;
