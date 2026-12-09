-- 書き込みRPCの再送と判定の順のうち、rpc_matrix.sqlの表に現れないものを確認する。
--   - 距離の変更履歴は呼んだ順に並ぶ
--   - create_distanceの確定済みのevent_idの再送は、規則の判定より先に行う
--   - 削除済みのラウンドを別のevent_idで削除する要求は、効かない結果(DISABLED)で返す
--   - 権限のない呼び出しは、確定済みのevent_idでも拒否される
-- 応答、呼び出し後の状態、同じevent_idの再送はrpc_matrix.sqlで固定している。

begin;

select plan(4);

create temp table rv_id (alias text primary key, id uuid not null);
insert into rv_id (alias, id) values
  ('E',   'd0000000-0000-0000-0000-000000000001'),
  ('N',   'd0000000-0000-0000-0000-000000000002'),
  ('R1',  'd0000000-0000-0000-0000-000000000010'),
  ('R2',  'd0000000-0000-0000-0000-000000000011'),
  ('RN',  'd0000000-0000-0000-0000-000000000012'),
  ('D3',  'd0000000-0000-0000-0000-000000000023'),
  ('DN',  'd0000000-0000-0000-0000-000000000024');

grant select on rv_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from rv_id where alias = p_alias $$;

-- イベントIDは呼び出しごとに連番で払い出す。
create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('d0000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

create function pg_temp.face() returns uuid
language sql stable
as $$ select id from public.target_faces order by id limit 1 $$;

insert into auth.users (id) values (pg_temp.id('E')), (pg_temp.id('N'));

-- R1: outdoor。R2: field。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R1'), 'Rev Outdoor', '2026-01-01', 'outdoor', 'recurve'),
  (pg_temp.id('R2'), 'Rev Field', '2026-01-01', 'field', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('R1'), pg_temp.id('E'), 1),
  (pg_temp.id('R2'), pg_temp.id('E'), 1);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 距離の変更履歴の順
-- ============================================================
select public.create_distance(pg_temp.ev(2), pg_temp.id('DN'), pg_temp.id('R1'), 'c', 30, 4, 3, pg_temp.face(), true);
select public.update_distance(pg_temp.ev(3), pg_temp.id('DN'), '{"distance":35}'::jsonb);
select public.disable_distance(pg_temp.ev(4), pg_temp.id('DN'));
select is(
  (select string_agg(type, ',' order by seq) from public.distance_events where distance_id = pg_temp.id('DN')),
  'CREATED,UPDATED,DISABLED',
  '距離の変更履歴は呼んだ順に並ぶ'
);

-- ============================================================
-- 重複の判定が、規則の判定より先に行われる
-- ============================================================
-- create_distance: Unmarkedの距離の作成を確定し、種別をフィールド以外へ変えた後に再送する。
select public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false);
select public.disable_distance(pg_temp.ev(33), pg_temp.id('D3'));
select public.update_round(pg_temp.ev(34), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb);
select is(
  public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false)
    || jsonb_build_object('format', (select format from public.rounds where id = pg_temp.id('R2'))),
  '{"applied":true,"reason":null,"format":"outdoor"}'::jsonb,
  'create_distance: 種別の変更後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返す'
);

-- ============================================================
-- 削除済みのラウンドへの別の操作ID
-- ============================================================
select public.create_round(pg_temp.ev(35), pg_temp.id('RN'), 'Rev New', '2026-01-01', 'outdoor', 'recurve', '[]'::jsonb);
select public.disable_round(pg_temp.ev(40), pg_temp.id('RN'));
select is(
  public.disable_round(pg_temp.ev(41), pg_temp.id('RN')),
  '{"applied":false,"reason":"DISABLED"}'::jsonb,
  '削除済みのラウンドを別のevent_idで削除する要求は、効かない結果(DISABLED)で返す'
);

-- ============================================================
-- 権限のない呼び出しは、確定済みのevent_idでも拒否される
-- ============================================================
select public.update_round(pg_temp.ev(1), pg_temp.id('R1'), '{"name":"Rev Outdoor 2","date":"2026-01-02"}'::jsonb);
select set_config('request.jwt.claim.sub', pg_temp.id('N')::text, true);
select throws_ok(
  format($$select public.update_round(%L, %L, '{"name":"Rev Outdoor 2"}'::jsonb)$$, pg_temp.ev(1), pg_temp.id('R1')),
  'PT403',
  'round_update_forbidden',
  '権限のない呼び出しは、確定済みのevent_idでも拒否される'
);

select * from finish();

rollback;
