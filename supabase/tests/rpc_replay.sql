-- 書き込みRPCの再送と判定の順のうち、rpc_matrix.sqlの表に現れないものを確認する。
--   - 距離の変更履歴は呼んだ順に並ぶ
--   - update_round・update_distance・create_distanceの確定済みのevent_idの再送は、規則の判定より先に行う
--   - record_shots・clear_shotsの配列の要素ごとの結果(確定済みと新しい要素の混在、同じマスの重複、空の配列)
--   - 削除済みのラウンドを別のevent_idで削除する要求は、効かない結果(DISABLED)で返す
--   - 権限のない呼び出しは、確定済みのevent_idでも拒否される
-- 応答、拒否の文言、呼び出し後の状態、同じevent_idの再送はrpc_matrix.sqlで固定している。

begin;

select plan(10);

create temp table rv_id (alias text primary key, id uuid not null);
insert into rv_id (alias, id) values
  ('E',   'd0000000-0000-0000-0000-000000000001'),
  ('N',   'd0000000-0000-0000-0000-000000000002'),
  ('R1',  'd0000000-0000-0000-0000-000000000010'),
  ('R2',  'd0000000-0000-0000-0000-000000000011'),
  ('RN',  'd0000000-0000-0000-0000-000000000012'),
  ('D1',  'd0000000-0000-0000-0000-000000000021'),
  ('D2',  'd0000000-0000-0000-0000-000000000022'),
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

-- 点数が無ければ消去の要素を作る。
create function pg_temp.shot(p_n int, p_distance text, p_end int, p_shot_number int, p_score int default null) returns jsonb
language sql stable
as $$
  select case when p_score is null
    then jsonb_build_object('shot_event_id', pg_temp.ev(p_n), 'distance_id', pg_temp.id(p_distance), 'end_number', p_end, 'shot_number', p_shot_number)
    else jsonb_build_object('shot_event_id', pg_temp.ev(p_n), 'distance_id', pg_temp.id(p_distance), 'end_number', p_end, 'shot_number', p_shot_number, 'score_str', p_score::text, 'score_int', p_score, 'shooter_number', 1)
  end
$$;

-- マスの点数(行が無ければ-)と、そのマスの履歴の件数。
create function pg_temp.cell(p_distance text, p_end int, p_shot_number int) returns text
language sql stable
as $$
  select format('score=%s events=%s',
    coalesce((select score_int::text from public.shots where distance_id = pg_temp.id(p_distance) and end_number = p_end and shot_number = p_shot_number), '-'),
    (select count(*) from public.shot_events where distance_id = pg_temp.id(p_distance) and end_number = p_end and shot_number = p_shot_number))
$$;

insert into auth.users (id) values (pg_temp.id('E')), (pg_temp.id('N'));

-- R1: outdoor。D1は矢なし、D2は矢あり。R2: field。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R1'), 'Rev Outdoor', '2026-01-01', 'outdoor', 'recurve'),
  (pg_temp.id('R2'), 'Rev Field', '2026-01-01', 'field', 'recurve');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('R1'), pg_temp.id('E'), 1),
  (pg_temp.id('R2'), pg_temp.id('E'), 1);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked) values
  (pg_temp.id('D1'), pg_temp.id('R1'), 'a', 70, 6, 6, pg_temp.face(), true),
  (pg_temp.id('D2'), pg_temp.id('R1'), 'b', 50, 6, 6, pg_temp.face(), true);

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
-- update_distance: 矢の無い距離を12エンド×3射へ変える更新を確定し、6エンド×6射へ戻して6射目に矢を記録した後に再送する。
-- 新しいevent_idなら、6射目の矢が収まらないため構成は効かない(UNFIT)。
select public.update_distance(pg_temp.ev(20), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 12, 'arrows_per_end', 3, 'target_face_id', pg_temp.face())));
select public.update_distance(pg_temp.ev(21), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 6, 'arrows_per_end', 6, 'target_face_id', pg_temp.face())));
select public.record_shots(jsonb_build_array(pg_temp.shot(22, 'D1', 1, 6, 9)));
select is(
  public.update_distance(pg_temp.ev(20), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 12, 'arrows_per_end', 3, 'target_face_id', pg_temp.face())))
    || jsonb_build_object('arrows_per_end', (select arrows_per_end from public.distances where id = pg_temp.id('D1'))),
  '{"applied":true,"applied_fields":["config"],"rejected_fields":[],"reason":null,"arrows_per_end":6}'::jsonb,
  'update_distance: 矢の記録後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返し、構成を変えない'
);

-- update_round: 種別をフィールド以外へ変える更新を確定し、フィールドへ戻してUnmarkedの距離を作った後に再送する。
-- 新しいevent_idなら、Unmarkedの距離が残るため種別は効かない(INVARIANT)。
select public.update_round(pg_temp.ev(30), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb);
select public.update_round(pg_temp.ev(31), pg_temp.id('R2'), '{"format":"field"}'::jsonb);
select public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false);
select is(
  public.update_round(pg_temp.ev(30), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb)
    || jsonb_build_object('format', (select format from public.rounds where id = pg_temp.id('R2'))),
  '{"applied":true,"applied_fields":["format"],"rejected_fields":[],"reason":null,"format":"field"}'::jsonb,
  'update_round: Unmarkedの距離が作られた後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返し、種別を変えない'
);

-- create_distance: Unmarkedの距離の作成を確定し、種別をフィールド以外へ変えた後に再送する。
select public.disable_distance(pg_temp.ev(33), pg_temp.id('D3'));
select public.update_round(pg_temp.ev(34), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb);
select is(
  public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false)
    || jsonb_build_object('format', (select format from public.rounds where id = pg_temp.id('R2'))),
  '{"applied":true,"reason":null,"format":"outdoor"}'::jsonb,
  'create_distance: 種別の変更後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返す'
);

-- ============================================================
-- 矢の配列の要素ごとの結果
-- ============================================================
-- (1,1)に9を記録し、別のevent_idで7に上書きした後、9の記録の再送と新しい要素を1つの配列で送る。
select public.record_shots(jsonb_build_array(pg_temp.shot(10, 'D2', 1, 1, 9)));
select public.record_shots(jsonb_build_array(pg_temp.shot(11, 'D2', 1, 1, 7)));
select is(
  public.record_shots(jsonb_build_array(pg_temp.shot(10, 'D2', 1, 1, 9), pg_temp.shot(12, 'D2', 1, 2, 5))),
  '[{"applied":true,"applied_fields":["score","shooter_number"],"rejected_fields":[],"reason":null},{"applied":true,"applied_fields":["score","shooter_number"],"rejected_fields":[],"reason":null}]'::jsonb,
  'record_shotsは、確定済みと新しい要素が混ざる配列で、要素ごとに効いた結果を返す'
);
select is(
  pg_temp.cell('D2', 1, 1) || ' ' || pg_temp.cell('D2', 1, 2),
  'score=7 events=2 score=5 events=1',
  'record_shotsの配列の確定済みの要素は、書き直さず履歴も増やさず、新しい要素だけを記録する'
);

select is(
  public.clear_shots(jsonb_build_array(pg_temp.shot(13, 'D2', 1, 1), pg_temp.shot(14, 'D2', 1, 1))),
  '[{"applied":true,"reason":null},{"applied":false,"reason":"MISSING"}]'::jsonb,
  'clear_shotsは、同じマスが配列に2回あれば、2つ目を効かない結果で返す'
);

select is(
  public.record_shots('[]'::jsonb),
  '[]'::jsonb,
  'record_shotsは、空の配列に空の配列を返す'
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
  null,
  '権限のない呼び出しは、確定済みのevent_idでも拒否される'
);

select * from finish();

rollback;
