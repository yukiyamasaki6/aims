-- ラウンドの状態（rounds.status）を、update_roundの差分のキー`status`で変える振る舞いのうち、rpc_matrix.sqlの表に現れないものを確認する。
--   - statusの変更のイベントの中身と、他の項目だけの変更が状態を変えないこと
-- RPC × 観点の網羅（権限、効く変更、不正な状態の値、削除済み、冪等性）はrpc_matrix.sqlで、作成したラウンドが入力中で始まることは規則の事例(apps/web/src/rounds/ledger/round-contract.db.test.ts)で固定している。

begin;

select plan(3);

create temp table st_id (alias text primary key, id uuid not null);
insert into st_id (alias, id) values
  ('E',  'f0000000-0000-0000-0000-000000000001'),
  ('R1', 'f0000000-0000-0000-0000-000000000010');

grant select on st_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from st_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('f0000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

insert into auth.users (id) values (pg_temp.id('E'));

insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R1'), 'Status 1', '2026-01-01', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('R1'), pg_temp.id('E'), 1);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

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

select * from finish();

rollback;
