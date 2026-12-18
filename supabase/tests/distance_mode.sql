-- 入力方式の切り替え(update_distanceの変更の項目mode)が、確定の時点で書く内容を確認する。
-- 応答と状態の要約、権限と入力の拒否はrpc_matrix.sqlで固定し、このファイルは和の引き継ぎ、矢の取消の履歴、変更の履歴の中身を持つ。

begin;

select plan(17);

create temp table dm_id (alias text primary key, id uuid not null);
insert into dm_id (alias, id) values
  ('E',   'a8000000-0000-0000-0000-000000000001'),
  ('A',   'a8000000-0000-0000-0000-000000000002'),
  ('R',   'a8000000-0000-0000-0000-000000000101'),
  ('D1',  'a8000000-0000-0000-0000-000000000201'),
  ('D2',  'a8000000-0000-0000-0000-000000000202'),
  ('D3',  'a8000000-0000-0000-0000-000000000203'),
  ('D4',  'a8000000-0000-0000-0000-000000000204'),
  ('D5',  'a8000000-0000-0000-0000-000000000205'),
  ('EV1', 'a8000000-0000-0000-0000-000000000301'),
  ('EV2', 'a8000000-0000-0000-0000-000000000302'),
  ('EV3', 'a8000000-0000-0000-0000-000000000303'),
  ('EV4', 'a8000000-0000-0000-0000-000000000304'),
  ('EV5', 'a8000000-0000-0000-0000-000000000305'),
  ('EVT', 'a8000000-0000-0000-0000-000000000306'),
  ('F1',  'a1000000-0000-0000-0000-000000000001');

grant select on dm_id to authenticated;

-- 切り替えの前後で比べる値。
create temp table dm_first (returned jsonb);
create temp table dm_before (shot_events bigint, distance_events bigint);
create temp table dm_counts (cleared bigint, distance_events bigint);
grant insert, select on dm_first, dm_before, dm_counts to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from dm_id where alias = p_alias $$;

-- 呼び出す利用者を切り替える。
create function pg_temp.act_as(p_alias text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_alias)::text, true) $$;

-- 距離へ、マスを順に埋める矢を記録する。矢は(エンド、射順、素点の表記、素点、射手の番号)の並び。
create function pg_temp.record(p_distance text, p_shots jsonb) returns void
language plpgsql
as $$
begin
  perform record_shots((
    select jsonb_agg(jsonb_build_object(
      'shot_event_id', gen_random_uuid(),
      'distance_id', pg_temp.id(p_distance),
      'end_number', (s ->> 0)::int,
      'shot_number', (s ->> 1)::int,
      'score_str', s ->> 2,
      'score_int', (s ->> 3)::int,
      'shooter_number', (s ->> 4)::int
    ))
    from jsonb_array_elements(p_shots) s
  ));
end;
$$;

-- 6エンド×6射のマスを、エンド1の1射目から順にn本ぶん並べる。素点の表記と素点は、並びの位置から関数で決める。
create function pg_temp.cells(p_from int, p_count int, p_scores text[], p_shooter int) returns jsonb
language sql
as $$
  select jsonb_agg(jsonb_build_array(
    (i / 6) + 1, (i % 6) + 1,
    p_scores[((i - p_from) % array_length(p_scores, 1)) + 1],
    case when p_scores[((i - p_from) % array_length(p_scores, 1)) + 1] = 'M' then 0
      else p_scores[((i - p_from) % array_length(p_scores, 1)) + 1]::int end,
    p_shooter
  ) order by i)
  from generate_series(p_from, p_from + p_count - 1) i
$$;

create function pg_temp.switch(p_event text, p_distance text, p_mode text) returns jsonb
language sql
as $$
  select update_distance(pg_temp.id(p_event), pg_temp.id(p_distance), jsonb_build_object('mode', p_mode))
$$;

-- ============================================================
-- fixture
-- ============================================================
-- R: Eが番号1、Aが番号2の所有者の屋外のラウンド。距離はどれも6エンド×6射、的はシードのA1(最高点10)。
--   D1: 矢30本(5エンド分)。M2本と、9が26本、8が2本で、素点の和は250。
--   D2: 小計入力で、小計300。
--   D3: 矢も小計も無い。
--   D4: 矢3本。
--   D5: Eが矢20本(9)、Aが矢10本(6)を記録する。素点の和は240。
insert into auth.users (id) select id from dm_id where alias in ('E', 'A');

set local role authenticated;
select pg_temp.act_as('E');
select create_round(
  gen_random_uuid(), pg_temp.id('R'), 'Mode Switch', '2026-01-01', 'outdoor', 'recurve',
  (
    select jsonb_agg(jsonb_build_object(
      'distance_event_id', gen_random_uuid(), 'id', pg_temp.id(d.alias), 'position_key', d.alias,
      'distance', 70, 'is_marked', true, 'total_ends', 6, 'arrows_per_end', 6,
      'target_face_id', pg_temp.id('F1'), 'mode', d.mode
    ))
    from (values ('D1', 'shots'), ('D2', 'total'), ('D3', 'shots'), ('D4', 'shots'), ('D5', 'shots')) d(alias, mode)
  )
);
reset role;
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('R'), pg_temp.id('A'), 2);

set local role authenticated;
select pg_temp.act_as('E');
select pg_temp.record('D1',
  pg_temp.cells(0, 2, array['M'], 1) || pg_temp.cells(2, 26, array['9'], 1) || pg_temp.cells(28, 2, array['8'], 1));
select update_distance(pg_temp.id('EVT'), pg_temp.id('D2'), '{"total":300}'::jsonb);
select pg_temp.record('D4', pg_temp.cells(0, 3, array['10'], 1));
select pg_temp.record('D5', pg_temp.cells(0, 20, array['9'], 1));
select pg_temp.act_as('A');
select pg_temp.record('D5', pg_temp.cells(20, 10, array['6'], 2));
select pg_temp.act_as('E');

-- ============================================================
-- 素点入力から小計入力へ
-- ============================================================
insert into dm_first select pg_temp.switch('EV1', 'D1', 'total');

select is(
  (select total from distances where id = pg_temp.id('D1')), 250::bigint,
  '素点入力から小計入力へ切り替えると、有効な矢の素点の和(Mは0)を小計にする'
);
select is(
  (select count(*) from shots where distance_id = pg_temp.id('D1')), 0::bigint,
  '素点入力から小計入力へ切り替えると、その距離の矢を全て消す'
);
select is(
  (select count(*) from shot_events where distance_id = pg_temp.id('D1') and type = 'CLEARED'), 30::bigint,
  '消した矢ごとに、矢の変更履歴へ取消の行を1行書く'
);
select ok(
  (select count(distinct (end_number, shot_number)) = 30
     and count(distinct event_id) = 30
     and bool_and(event_id <> pg_temp.id('EV1'))
   from shot_events where distance_id = pg_temp.id('D1') and type = 'CLEARED'),
  '取消の行はマスごとに1行で、イベントIDはサーバーが振り、切り替えの呼び出しのevent_idと異なる'
);
select results_eq(
  $$select type, array(select unnest(set_fields) order by 1), total
    from distance_events where distance_id = pg_temp.id('D1') and type = 'UPDATED'$$,
  $$values ('UPDATED'::text, array['mode', 'total'], 250::bigint)$$,
  '切り替えは、距離の変更履歴にset_fieldsがmodeとtotalの更新の行を1行書き、引き継いだ小計を記録する'
);

-- ============================================================
-- 小計入力から素点入力へ
-- ============================================================
select pg_temp.switch('EV2', 'D2', 'shots');

select is(
  (select total from distances where id = pg_temp.id('D2')), null::bigint,
  '小計入力から素点入力へ切り替えると、小計を消す'
);
select results_eq(
  $$select array(select unnest(set_fields) order by 1), total
    from distance_events where event_id = pg_temp.id('EV2')$$,
  $$values (array['mode', 'total'], null::bigint)$$,
  '小計入力から素点入力への切り替えは、set_fieldsがmodeとtotalで、小計NULLの更新の行を1行書く'
);

-- ============================================================
-- 未入力の距離の切り替え
-- ============================================================
select pg_temp.switch('EV3', 'D3', 'total');

select is(
  (select total from distances where id = pg_temp.id('D3')), null::bigint,
  '矢の無い距離を小計入力へ切り替えると、小計は未入力(NULL)のまま'
);
select is(
  (select count(*) from shot_events where distance_id = pg_temp.id('D3') and type = 'CLEARED'), 0::bigint,
  '矢の無い距離の切り替えは、取消の行を書かない'
);
select is(
  (select count(*) from distance_events where event_id = pg_temp.id('EV3')), 1::bigint,
  '矢の無い距離の切り替えも、距離の変更履歴に更新の行を1行書く'
);

-- ============================================================
-- 同じ方式
-- ============================================================
insert into dm_before values (
  (select count(*) from shot_events where distance_id = pg_temp.id('D4')),
  (select count(*) from distance_events where distance_id = pg_temp.id('D4'))
);
select pg_temp.switch('EV4', 'D4', 'shots');

select results_eq(
  $$select (select count(*) from shots where distance_id = pg_temp.id('D4')),
           (select mode from distances where id = pg_temp.id('D4')),
           (select total from distances where id = pg_temp.id('D4'))$$,
  $$values (3::bigint, 'shots'::text, null::bigint)$$,
  '今と同じ方式への切り替えは、矢と方式と小計を変えない'
);
select is(
  (select count(*) from shot_events where distance_id = pg_temp.id('D4')), (select shot_events from dm_before),
  '今と同じ方式への切り替えは、矢の変更履歴を書かない'
);
select is(
  (select count(*) from distance_events where distance_id = pg_temp.id('D4')), (select distance_events from dm_before),
  '今と同じ方式への切り替えは、距離の変更履歴を書かない'
);

-- ============================================================
-- 確定の前に、ほかの所有者が記録した矢
-- ============================================================
select pg_temp.switch('EV5', 'D5', 'total');

select is(
  (select total from distances where id = pg_temp.id('D5')), 240::bigint,
  '切り替えの確定の前にほかの所有者が記録した矢も、小計の和に含める'
);
select is(
  (select count(*) from shot_events where distance_id = pg_temp.id('D5') and type = 'CLEARED'), 30::bigint,
  'ほかの所有者が記録した矢も、矢ごとに取消の行を書く'
);

-- ============================================================
-- 再送
-- ============================================================
insert into dm_counts values (
  (select count(*) from shot_events where distance_id = pg_temp.id('D1') and type = 'CLEARED'),
  (select count(*) from distance_events where distance_id = pg_temp.id('D1'))
);

select is(
  pg_temp.switch('EV1', 'D1', 'total'), (select returned from dm_first),
  '同じevent_idの切り替えの再送は、記録した結果を返す'
);
select results_eq(
  $$select (select total from distances where id = pg_temp.id('D1')),
           (select count(*) from shot_events where distance_id = pg_temp.id('D1') and type = 'CLEARED'),
           (select count(*) from distance_events where distance_id = pg_temp.id('D1'))$$,
  $$select 250::bigint, cleared, distance_events from dm_counts$$,
  '同じevent_idの切り替えの再送は、小計、取消の行、距離の変更履歴を変えない'
);

select * from finish();
rollback;
