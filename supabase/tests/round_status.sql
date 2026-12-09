-- ラウンドの状態（rounds.status）を、update_roundの差分のキー`status`で変える振る舞いのうち、rpc_matrix.sqlの表に現れないものを確認する。
--   - create_roundで作ったラウンドの初期状態と、CREATEDのイベントのstatus列
--   - statusの変更のイベントの中身と、他の項目だけの変更が状態を変えないこと
--   - 不正な状態の値
-- RPC × 観点の網羅（権限、効く変更、削除済み、冪等性）はrpc_matrix.sqlで固定している。

begin;

select plan(7);

create temp table st_id (alias text primary key, id uuid not null);
insert into st_id (alias, id) values
  ('E',  'f0000000-0000-0000-0000-000000000001'),
  ('R1', 'f0000000-0000-0000-0000-000000000010'),
  ('RN', 'f0000000-0000-0000-0000-000000000013');

grant select on st_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from st_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('f0000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

create function pg_temp.status(p_alias text) returns text
language sql stable
as $$ select status from public.rounds where id = pg_temp.id(p_alias) $$;

insert into auth.users (id) values (pg_temp.id('E'));

insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R1'), 'Status 1', '2026-01-01', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('R1'), pg_temp.id('E'), 1);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- create_roundで作るラウンドは入力中で始まる。
select public.create_round(
  pg_temp.ev(1), pg_temp.id('RN'), 'Created', '2026-01-02', 'outdoor', 'recurve',
  jsonb_build_array(jsonb_build_object('distance_event_id', 'f0000000-0000-0000-0000-0000000e0100', 'id', 'f0000000-0000-0000-0000-0000000000d1', 'position_key', 'a', 'distance', 50, 'total_ends', 6, 'arrows_per_end', 6, 'target_face_id', (select id from public.target_faces order by id limit 1), 'is_marked', true))
);
select is(pg_temp.status('RN'), 'in_progress', 'create_round: 作成直後のラウンドは入力中になる');
select is((select status from public.round_events where event_id = pg_temp.ev(1)), null, 'create_round: CREATEDのイベントはstatusを持たない');

-- ============================================================
-- statusの変更のイベント
-- ============================================================

-- When: 入力中のラウンドを完了へ変える
select public.update_round(pg_temp.ev(10), pg_temp.id('R1'), '{"status":"completed"}');

-- Then: イベントにはstatusが残る
select is(
  (select set_fields::text || '/' || status from public.round_events where event_id = pg_temp.ev(10)),
  '{status}/completed',
  'update_round: イベントのset_fieldsとstatusが記録される'
);
select is(
  (select name from public.round_events where event_id = pg_temp.ev(10)) is null, true,
  'update_round: statusだけの変更では他の項目の値はイベントに残らない'
);

-- When: 別の操作で名前だけを変える
select public.update_round(pg_temp.ev(14), pg_temp.id('R1'), '{"name":"Renamed Only"}');
select is(
  (select name || '/' || status from public.rounds where id = pg_temp.id('R1')),
  'Renamed Only/completed',
  'update_round: 名前だけの変更は状態を変えない'
);

-- ============================================================
-- 不正値
-- ============================================================

select throws_ok(
  format($$select public.update_round(%L, %L, '{"status":"done"}')$$, pg_temp.ev(20), pg_temp.id('R1')),
  'PT422', 'round_status_invalid', 'update_round: 未知の状態はPT422'
);
select throws_ok(
  format($$select public.update_round(%L, %L, '{"status":null}')$$, pg_temp.ev(22), pg_temp.id('R1')),
  'PT422', 'round_status_invalid', 'update_round: 文字列でない状態(null)はPT422'
);

select * from finish();

rollback;
