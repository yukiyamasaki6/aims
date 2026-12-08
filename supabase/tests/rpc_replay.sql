-- 書き込みRPCの応答の形と、重複したevent_idの再送の扱いを確認する。
--   - 書き込みRPCの返り値（重複の再送は記録した結果）
--   - record_shots/clear_shotsは、入力の順の要素ごとの結果の配列を返す
--   - 確定済みのevent_idの再送は、規則の判定より先に行い、効いた項目を同じ形で返す
--   - 権限のない呼び出しは、確定済みのevent_idでも拒否される
-- 呼び出しの権限と入力の検証はrpc_matrix.sqlで固定している。

begin;

select plan(41);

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

-- 点数が無ければクリアの要素を作る。
create function pg_temp.shot(p_n int, p_distance text, p_end int, p_shot_number int, p_score int default null) returns jsonb
language sql stable
as $$
  select case when p_score is null
    then jsonb_build_object('shot_event_id', pg_temp.ev(p_n), 'distance_id', pg_temp.id(p_distance), 'end_number', p_end, 'shot_number', p_shot_number)
    else jsonb_build_object('shot_event_id', pg_temp.ev(p_n), 'distance_id', pg_temp.id(p_distance), 'end_number', p_end, 'shot_number', p_shot_number, 'score_str', p_score::text, 'score_int', p_score, 'shooter_number', 1)
  end
$$;

-- 配列の応答の、要素ごとのapplied。
create function pg_temp.applied(p_results jsonb) returns boolean[]
language sql immutable
as $$
  select coalesce(array_agg((e ->> 'applied')::boolean order by ord), '{}'::boolean[])
  from jsonb_array_elements(p_results) with ordinality as t(e, ord)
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
-- 返り値: ラウンド・距離
-- ============================================================
select is(
  public.create_round(pg_temp.ev(35), pg_temp.id('RN'), 'Rev New', '2026-01-01', 'outdoor', 'recurve', '[]'::jsonb),
  '{"applied":true,"reason":null}'::jsonb,
  'create_roundは効いた結果を返す'
);
select is(
  public.create_round(pg_temp.ev(35), pg_temp.id('RN'), 'Rev New', '2026-01-01', 'outdoor', 'recurve', '[]'::jsonb),
  '{"applied":true,"reason":null}'::jsonb,
  'create_roundの同じevent_idの再送は、記録した結果を返す'
);
select is(
  (select count(*) from public.round_events where round_id = pg_temp.id('RN')),
  1::bigint,
  'create_roundの再送はイベントを増やさない'
);

select ok(
  (public.update_round(pg_temp.ev(1), pg_temp.id('R1'), '{"name":"Rev Outdoor 2","date":"2026-01-02"}'::jsonb) ->> 'applied')::boolean,
  'update_roundが効く'
);
select is(
  public.update_round(pg_temp.ev(1), pg_temp.id('R1'), '{"name":"Rev Outdoor 2","date":"2026-01-02"}'::jsonb),
  '{"applied":true,"applied_fields":["name","date"],"rejected_fields":[],"reason":null}'::jsonb,
  'update_roundの同じevent_idの再送は、効いた項目を返す'
);
select is(
  (select count(*) from public.round_events where round_id = pg_temp.id('R1')),
  1::bigint,
  'update_roundの再送はイベントを増やさない'
);

select ok(
  (public.create_distance(pg_temp.ev(2), pg_temp.id('DN'), pg_temp.id('R1'), 'c', 30, 4, 3, pg_temp.face(), true) ->> 'applied')::boolean,
  'create_distanceが効く'
);
select is(
  public.create_distance(pg_temp.ev(2), pg_temp.id('DN'), pg_temp.id('R1'), 'c', 30, 4, 3, pg_temp.face(), true),
  '{"applied":true,"reason":null}'::jsonb,
  'create_distanceの再送は記録した結果を返す'
);

select ok(
  (public.update_distance(pg_temp.ev(3), pg_temp.id('DN'), '{"distance":35}'::jsonb) ->> 'applied')::boolean,
  'update_distanceが効く'
);
select is(
  public.update_distance(pg_temp.ev(3), pg_temp.id('DN'), '{"distance":35}'::jsonb),
  '{"applied":true,"applied_fields":["distance"],"rejected_fields":[],"reason":null}'::jsonb,
  'update_distanceの再送は、効いた項目を返す'
);

select ok(
  (public.disable_distance(pg_temp.ev(4), pg_temp.id('DN')) ->> 'applied')::boolean,
  'disable_distanceが効く'
);
select is(
  public.disable_distance(pg_temp.ev(4), pg_temp.id('DN')),
  '{"applied":true,"reason":null}'::jsonb,
  'disable_distanceの再送は記録した結果を返す'
);
select is(
  (select string_agg(type, ',' order by seq) from public.distance_events where distance_id = pg_temp.id('DN')),
  'CREATED,UPDATED,DISABLED',
  '距離の変更履歴は呼んだ順に並び、再送はイベントを増やさない'
);

-- ============================================================
-- 返り値: 矢
-- ============================================================
select is(
  public.record_shots(jsonb_build_array(pg_temp.shot(10, 'D2', 1, 1, 9), pg_temp.shot(11, 'D2', 1, 2, 8))),
  '[{"applied":true,"applied_fields":["score","shooter_number"],"rejected_fields":[],"reason":null},{"applied":true,"applied_fields":["score","shooter_number"],"rejected_fields":[],"reason":null}]'::jsonb,
  'record_shotsは入力の順の要素ごとの結果を返す'
);
select is(
  pg_temp.applied(public.record_shots(jsonb_build_array(pg_temp.shot(12, 'D2', 2, 1, 7), pg_temp.shot(13, 'D2', 2, 1, 6)))),
  array[true, true],
  'record_shotsは同じマスが配列に複数あれば、どちらも効く'
);
select is(
  (select string_agg(score_int::text, ',' order by seq) from public.shot_events where distance_id = pg_temp.id('D2') and end_number = 2 and shot_number = 1),
  '7,6',
  '同じ要求で同じマスに2回記録した矢の変更履歴は、要素の順に並ぶ'
);
select is(
  pg_temp.applied(public.record_shots(jsonb_build_array(pg_temp.shot(10, 'D2', 1, 1, 9), pg_temp.shot(14, 'D2', 1, 3, 5), pg_temp.shot(13, 'D2', 2, 1, 6)))),
  array[true, true, true],
  'record_shotsは新規と重複が混ざる配列で各要素の結果を返す'
);
select is(
  (select count(*) from public.shot_events where distance_id = pg_temp.id('D2')),
  5::bigint,
  'record_shotsの重複の要素はイベントを増やさない'
);
select is(
  pg_temp.applied(public.clear_shots(jsonb_build_array(pg_temp.shot(15, 'D2', 1, 1), pg_temp.shot(16, 'D2', 1, 1)))),
  array[true, false],
  'clear_shotsは同じマスが配列に複数あれば、2つ目は効かない結果で返す'
);
select is(
  pg_temp.applied(public.clear_shots(jsonb_build_array(pg_temp.shot(15, 'D2', 1, 1), pg_temp.shot(17, 'D2', 4, 1)))),
  array[true, false],
  'clear_shotsは重複の要素に記録した結果を、行の無いマスに効かない結果を返す'
);
select ok(
  (select disabled_at is not null from public.shots where distance_id = pg_temp.id('D2') and end_number = 1 and shot_number = 1),
  '取り消したマスの行は、disabled_atを持つ'
);
select is(
  public.record_shots('[]'::jsonb),
  '[]'::jsonb,
  'record_shotsは空の配列に空の配列を返す'
);

-- ============================================================
-- 重複の判定が、規則の判定より先に行われる
-- ============================================================
-- update_distance: 矢のない距離の構成を変える更新を確定し、矢を記録した後に再送する。
select ok(
  (public.update_distance(pg_temp.ev(20), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 4, 'arrows_per_end', 6, 'target_face_id', pg_temp.face()))) ->> 'applied')::boolean,
  '準備: 構成を変えるupdate_distanceが確定する'
);
select is(
  pg_temp.applied(public.record_shots(jsonb_build_array(pg_temp.shot(21, 'D1', 4, 1, 9)))),
  array[true],
  '準備: その距離の4エンド目へ矢を記録する'
);
select is(
  public.update_distance(pg_temp.ev(20), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 4, 'arrows_per_end', 6, 'target_face_id', pg_temp.face()))),
  '{"applied":true,"applied_fields":["config"],"rejected_fields":[],"reason":null}'::jsonb,
  'update_distance: 矢の記録後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返す'
);
select is(
  public.update_distance(pg_temp.ev(22), pg_temp.id('D1'), jsonb_build_object('config', jsonb_build_object('total_ends', 3, 'arrows_per_end', 6, 'target_face_id', pg_temp.face()))),
  '{"applied":false,"applied_fields":[],"rejected_fields":[{"field":"config","reason":"UNFIT"}],"reason":null}'::jsonb,
  'update_distance: 新しいevent_idで矢が無効になる構成へ変える更新は、UNFITで効かない'
);
select is(
  (select count(*) from public.distance_events where event_id = pg_temp.ev(22)),
  0::bigint,
  'update_distance: 効かなかった更新は、イベントを残さない'
);

-- update_round: 種別を変える更新を確定し、フィールドへ戻してUnmarkedの距離を作った後に再送する。
select ok(
  (public.update_round(pg_temp.ev(30), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb) ->> 'applied')::boolean,
  '準備: 種別を変えるupdate_roundが確定する'
);
select ok(
  (public.update_round(pg_temp.ev(31), pg_temp.id('R2'), '{"format":"field"}'::jsonb) ->> 'applied')::boolean,
  '準備: フィールドへ戻す'
);
select ok(
  (public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false) ->> 'applied')::boolean,
  '準備: Unmarkedの距離を作る'
);
select is(
  public.update_round(pg_temp.ev(30), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb),
  '{"applied":true,"applied_fields":["format"],"rejected_fields":[],"reason":null}'::jsonb,
  'update_round: Unmarkedの距離が作られた後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返す'
);

-- create_distance: Unmarkedの距離の作成を確定し、種別を変えた後に再送する。
select ok(
  (public.disable_distance(pg_temp.ev(33), pg_temp.id('D3')) ->> 'applied')::boolean,
  '準備: Unmarkedの距離を無効化して、種別を変えられるようにする'
);
select ok(
  (public.update_round(pg_temp.ev(34), pg_temp.id('R2'), '{"format":"outdoor"}'::jsonb) ->> 'applied')::boolean,
  '準備: フィールド以外へ変更する'
);
select is(
  public.create_distance(pg_temp.ev(32), pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.face(), false),
  '{"applied":true,"reason":null}'::jsonb,
  'create_distance: 種別の変更後でも、確定済みのevent_idの再送は効かないと判定されず記録した結果を返す'
);

-- ============================================================
-- 返り値: disable_round と、削除済みへの別の操作ID
-- ============================================================
select is(
  public.disable_round(pg_temp.ev(40), pg_temp.id('RN')),
  '{"applied":true,"reason":null}'::jsonb,
  'disable_roundは他のRPCと同じjsonbで、効いた結果を返す'
);
select is(
  public.disable_round(pg_temp.ev(40), pg_temp.id('RN')),
  '{"applied":true,"reason":null}'::jsonb,
  'disable_roundの同じevent_idの再送は、記録した結果を返す'
);
select is(
  public.disable_round(pg_temp.ev(41), pg_temp.id('RN')),
  '{"applied":false,"reason":"DISABLED"}'::jsonb,
  '削除済みのラウンドを別のevent_idで削除する要求は、効かない結果(DISABLED)で返す'
);
select is(
  (select count(*) from public.round_events where round_id = pg_temp.id('RN')),
  2::bigint,
  '削除済みのラウンドへの別のevent_idの削除は、イベントを増やさない'
);
select is(
  public.clear_shots(jsonb_build_array(pg_temp.shot(42, 'D2', 1, 1))),
  '[{"applied":false,"reason":"DISABLED"}]'::jsonb,
  '取り消し済みのマスを別のevent_idで取り消す要求は、効かない結果(DISABLED)で返す'
);
select is(
  (select count(*) from public.shot_events where distance_id = pg_temp.id('D2') and end_number = 1 and shot_number = 1),
  2::bigint,
  '取り消し済みのマスへの別のevent_idの取り消しは、イベントを増やさない'
);

-- 権限のない呼び出しは、確定済みのevent_idでも拒否される。
select set_config('request.jwt.claim.sub', pg_temp.id('N')::text, true);
select throws_ok(
  format($$select public.update_round(%L, %L, '{"name":"Rev Outdoor 2"}'::jsonb)$$, pg_temp.ev(1), pg_temp.id('R1')),
  'PT403',
  'round_update_forbidden',
  '権限のない呼び出しは、確定済みのevent_idでも拒否される'
);

select * from finish();

rollback;
