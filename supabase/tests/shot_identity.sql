-- 矢のマス(distance_id, end_number, shot_number)の記録のうち、rpc_matrix.sqlの表に現れない振る舞いを確認する。
--   - record_shotsとclear_shotsの履歴の行は、種別・set_fields・射手番号・マス・着弾位置を持つ。clear_shotsは消した行の射手番号を写し、着弾位置を持たない
--   - clear_shotsで消した後に前の記録を同じevent_idで再送しても、矢は戻らない
--   - shotsの行は、マスの番号のCHECK制約と、マスの主キーで守る
-- RPC × 観点（権限、入力検証、冪等性、マスの範囲）はrpc_matrix.sql、射手の指定の検査はshooters.sqlで固定している。

begin;

select plan(5);

create temp table si_id (alias text primary key, id uuid not null);
insert into si_id (alias, id) values
  ('E',  'f1000000-0000-0000-0000-000000000001'),
  ('R',  'f1000000-0000-0000-0000-000000000010'),
  ('D',  'f1000000-0000-0000-0000-000000000020');

grant select on si_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from si_id where alias = p_alias $$;

-- イベントIDは番号から作る。
create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('f1000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

create function pg_temp.face() returns uuid
language sql stable
as $$ select id from public.target_faces order by id limit 1 $$;

-- 記録の要素。射手は指定しなければ射手1にする。p_extraでキーを足すか上書きする。
create function pg_temp.rec(p_event int, p_end int, p_number int, p_score int, p_extra jsonb default '{}') returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'shot_event_id', pg_temp.ev(p_event), 'distance_id', pg_temp.id('D'),
    'end_number', p_end, 'shot_number', p_number, 'score_str', p_score::text, 'score_int', p_score, 'shooter_number', 1
  ) || p_extra
$$;

create function pg_temp.clr(p_event int, p_end int, p_number int) returns jsonb
language sql stable
as $$ select jsonb_build_object('shot_event_id', pg_temp.ev(p_event), 'distance_id', pg_temp.id('D'), 'end_number', p_end, 'shot_number', p_number) $$;

-- 1要素の結果を 理由または効いた{効いた属性} で表す。
create function pg_temp.res(p_results jsonb) returns text
language sql immutable
as $$
  select coalesce(e ->> 'reason', 'applied')
    || coalesce('{' || (select string_agg(f, ',') from jsonb_array_elements_text(case when jsonb_typeof(e -> 'applied_fields') = 'array' then e -> 'applied_fields' else '[]' end) f) || '}', '')
  from (select p_results -> 0 as e) t
$$;

-- マスの行を 点数/射手番号 で表す。行が無ければabsentである。
create function pg_temp.st(p_end int, p_number int) returns text
language sql stable
as $$
  select coalesce((
    select s.score_str || '/s' || s.shooter_number
    from public.shots s
    where s.distance_id = pg_temp.id('D') and s.end_number = p_end and s.shot_number = p_number
  ), 'absent')
$$;

-- イベントを 種別/set_fields/射手番号/マス@着弾位置 で表す。着弾位置が無ければ@-である。
create function pg_temp.evst(p_event int) returns text
language sql stable
as $$
  select coalesce((
    select e.type || '/' || coalesce(array_to_string(e.set_fields, ','), '-') || '/s' || e.shooter_number
      || '/' || e.end_number || '#' || e.shot_number
      || '@' || coalesce(e.x || ',' || e.y, '-')
    from public.shot_events e
    where e.event_id = pg_temp.ev(p_event)
  ), 'absent')
$$;

insert into auth.users (id) values (pg_temp.id('E'));

-- E: 射手1の所有者。D: 6エンド×6射。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R'), 'Shot Identity', '2026-01-01', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('R'), pg_temp.id('E'), 1);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked) values
  (pg_temp.id('D'), pg_temp.id('R'), 'a', 70, 6, 6, pg_temp.face(), true);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 履歴の行
-- ============================================================

select public.record_shots(jsonb_build_array(pg_temp.rec(1, 1, 1, 9, '{"x":-12.34,"y":5.6}')));
select is(pg_temp.evst(1), 'RECORDED/score,shooter_number,position/s1/1#1@-12.34,5.60', '記録の履歴はマスと射手番号と着弾位置を持ち、点数と射手番号と着弾位置をset_fieldsに残す');

-- Given: 射手2の着弾位置のある矢。When: 消す
select public.record_shots(jsonb_build_array(pg_temp.rec(2, 2, 1, 9, '{"shooter_number":2,"x":3,"y":-4}')));
select public.clear_shots(jsonb_build_array(pg_temp.clr(3, 2, 1)));
select is(pg_temp.evst(3), 'CLEARED/-/s2/2#1@-', '消去の履歴は消した行の射手番号とマスを持ち、set_fieldsと着弾位置を持たない');

-- ============================================================
-- 消した後の再送
-- ============================================================

-- Given: 記録したマスを消す。When: 消す前の記録を、同じevent_idで再送する
select public.record_shots(jsonb_build_array(pg_temp.rec(4, 3, 1, 9)));
select public.clear_shots(jsonb_build_array(pg_temp.clr(5, 3, 1)));
select is(
  pg_temp.res(public.record_shots(jsonb_build_array(pg_temp.rec(4, 3, 1, 9)))) || ' ' || pg_temp.st(3, 1)
    || ' events=' || (select count(*) from public.shot_events where distance_id = pg_temp.id('D') and end_number = 3),
  'applied{score,shooter_number,position} absent events=2',
  '消した後に前の記録を同じevent_idで再送すると、効いた結果を返し、矢を戻さず、履歴も増やさない'
);

reset role;

-- ============================================================
-- DBの制約
-- ============================================================

select throws_ok(
  format($$insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values (%L, %L, 4, 0, 1, '9', 9)$$, pg_temp.id('R'), pg_temp.id('D')),
  '23514',
  null,
  'RPCを通らないマスの番号0の挿入はCHECK制約で止まる'
);
select throws_ok(
  format($$insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values (%L, %L, 1, 1, 1, '9', 9)$$, pg_temp.id('R'), pg_temp.id('D')),
  '23505',
  null,
  'RPCを通らない挿入でも、同じマスの2行目は主キーで止まる'
);
select * from finish();

rollback;
