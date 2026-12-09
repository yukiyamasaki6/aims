-- 項目ごとの自動解決（update_round / update_distanceのp_changes）で、イベントのset_fieldsに効いた項目だけが残ることを確認する。
--   - 効かなかった項目はset_fieldsに残らない
--   - 同じ操作のis_markedと距離(m)は、両方がset_fieldsに残る
--   - configはset_fieldsでは3項目に展開して残る
-- 応答と呼び出し後の状態（効いた項目、効かなかった項目と理由）はrpc_matrix.sqlで固定している。

begin;

select plan(3);

create temp table fa_id (alias text primary key, id uuid not null);
insert into fa_id (alias, id) values
  ('E',  'e0000000-0000-0000-0000-000000000001'),
  ('RF', 'e0000000-0000-0000-0000-000000000010'),
  ('U',  'e0000000-0000-0000-0000-000000000021'),
  ('S',  'e0000000-0000-0000-0000-000000000022');

grant select on fa_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from fa_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('e0000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

create function pg_temp.face() returns uuid
language sql stable
as $$ select id from public.target_faces order by id limit 1 $$;

create function pg_temp.set_fields(p_event int) returns text
language sql stable
as $$
  select coalesce(array_to_string((select set_fields from public.round_events where event_id = pg_temp.ev(p_event)
    union all select set_fields from public.distance_events where event_id = pg_temp.ev(p_event)), ','), '-')
$$;

insert into auth.users (id) values (pg_temp.id('E'));

-- RF: field。U: Unmarkedで距離(m)の無い距離。S: Markedの距離（6x6）。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('RF'), 'Auto Field', '2026-01-01', 'field', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('RF'), pg_temp.id('E'), 1);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked) values
  (pg_temp.id('U'), pg_temp.id('RF'), 'a', null, 6, 6, pg_temp.face(), false),
  (pg_temp.id('S'), pg_temp.id('RF'), 'b', 50, 6, 6, pg_temp.face(), true);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- When: Unmarkedの距離を持つフィールドのラウンドへ、名前の変更とフィールド以外への種別の変更を同時に送る
select public.update_round(pg_temp.ev(10), pg_temp.id('RF'), '{"name":"Auto Field Renamed","format":"outdoor"}');
select is(pg_temp.set_fields(10), 'name', 'update_round: イベントのset_fieldsには効いた項目だけが残る');

-- When: Markedにする変更と距離(m)の設定を同じ操作で送る
select public.update_distance(pg_temp.ev(20), pg_temp.id('U'), '{"is_marked":true,"distance":60}');
select is(pg_temp.set_fields(20), 'distance,is_marked', 'update_distance: 同じ操作のMarkedと距離(m)は、両方がset_fieldsに残る');

-- When: configを変える
select public.update_distance(pg_temp.ev(31), pg_temp.id('S'),
  jsonb_build_object('config', jsonb_build_object('total_ends', 3, 'arrows_per_end', 4, 'target_face_id', pg_temp.face())));
select is(pg_temp.set_fields(31), 'total_ends,arrows_per_end,target_face_id', 'update_distance: configのset_fieldsは3項目に展開される');

select * from finish();

rollback;
