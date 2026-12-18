-- rounds / distances の表の制約と、ラウンド・距離・矢の変更履歴の記録を確認する。
-- RPC × 観点（権限、入力検証、冪等性、削除済み）はrpc_matrix.sql、表の読める範囲はrls_matrix.sql、shotsの制約はshot_identity.sqlで固定している。
-- 制約は、それぞれ1件の検査で確かめる。上限ちょうどの値が通ることは、rpc_matrix.sqlのat_limitの行が確かめる。

begin;

select plan(20);

-- 制約のテスト向けのfixture生成ヘルパー。プロダクションの
-- create_roundはid/position_keyを必須とするため、簡潔なfixtureの入力を、
-- create_roundの入力形式へ補う。create_roundの契約はrpc_matrix.sqlで検証する。
-- このテスト用関数は最後のrollbackでDBに残らない。
create function create_test_round(
  p_name text,
  p_date date,
  p_format text,
  p_bow_type text,
  p_distances jsonb
) returns uuid
language plpgsql
volatile
as $$
declare
  v_round_id uuid := gen_random_uuid();
  v_result jsonb;
begin
  with normalized_distances as (
    select coalesce(
      jsonb_agg(
        distance || jsonb_build_object(
          'distance_event_id', gen_random_uuid(),
          'id', gen_random_uuid(),
          'position_key', lpad(ordinality::text, 12, '0'),
          'is_marked', coalesce((distance ->> 'is_marked')::boolean, true)
        )
        order by ordinality
      ),
      '[]'::jsonb
    ) as distances
    from jsonb_array_elements(p_distances) with ordinality as items(distance, ordinality)
  )
  select create_round(
    gen_random_uuid(), v_round_id, p_name, p_date, p_format, p_bow_type, distances
  )
  into v_result
  from normalized_distances;
  return v_round_id;
end;
$$;

-- ============================================================
-- rounds / distances: format / bow_type / target_faceのCHECK・外部キー制約
-- ============================================================

insert into auth.users (id) values ('b0000000-0000-0000-0000-000000000003');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-000000000003', true);

select create_test_round('Format Test Round', current_date, 'outdoor', 'recurve',
  '[{"distance":70,"total_ends":6,"arrows_per_end":6,"target_face_id":"a1000000-0000-0000-0000-000000000001"}]'::jsonb
) as round_id \gset

-- rounds/distancesへの直接UPDATEはRLSで拒否されるため、ここではRLS対象外の
-- 接続ロールに戻し、CHECK/FK制約そのものの検証に限定する。
reset role;

select throws_ok(
  $$update public.rounds set format = 'invalid' where id = '$$ || :'round_id' || $$'$$,
  '23514',
  null,
  '不正なformatはCHECK制約で拒否される'
);

select throws_ok(
  $$update public.rounds set bow_type = 'invalid' where id = '$$ || :'round_id' || $$'$$,
  '23514',
  null,
  '不正なbow_typeはCHECK制約で拒否される'
);

select throws_ok(
  $$update public.distances set target_face_id = '00000000-0000-0000-0000-000000000000'
    where round_id = '$$ || :'round_id' || $$'$$,
  '23503',
  null,
  '存在しないtarget_face_idは外部キー制約で拒否される'
);

-- ============================================================
-- distances.is_marked
-- ============================================================

insert into auth.users (id) values ('b0000000-0000-0000-0000-000000000005');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-000000000005', true);

select create_test_round('Marked Test Round', current_date, 'field', 'recurve', '[]'::jsonb
) as marked_round_id \gset

-- 以降はdistancesのCHECK制約そのものの検証であり、RLS/RPCの権限とは無関係
-- なため、RLS対象外の接続ロールに戻して直接INSERTで検証する。
reset role;

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
    values
      ('$$ || :'marked_round_id' || $$', '4', null, 6, 6, 'a1000000-0000-0000-0000-000000000001', true)$$,
  '23514',
  null,
  'is_marked=trueでdistanceがnullだとCHECK制約で拒否される'
);

-- ============================================================
-- distances: distance/total_ends/arrows_per_endの1以上の整数CHECK制約
-- ============================================================

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '10', 0, 6, 6, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'distance=0はCHECK制約で拒否される'
);

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '10', 70, 0, 6, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'total_ends=0はCHECK制約で拒否される'
);

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '10', 70, 6, 0, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'arrows_per_end=0はCHECK制約で拒否される'
);

select lives_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '10', 1, 1, 1, 'a1000000-0000-0000-0000-000000000001')$$,
  'distance/total_ends/arrows_per_endが1（境界値）なら挿入できる'
);

-- ============================================================
-- distances: distance/total_ends/arrows_per_endの実用上の上限CHECK制約
-- ============================================================
-- 上限は距離(m)100・総エンド数60・射数/エンド12。他の項目は通常の値にして、その項目の制約だけが原因だと特定できるようにする。
-- 値そのものが検証の対象のため、上限を1超える値を使う。

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '30', 101, 6, 6, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'distance=101（上限超過）はCHECK制約で拒否される'
);

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '30', 70, 61, 6, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'total_ends=61（上限超過）はCHECK制約で拒否される'
);

select throws_ok(
  $$insert into public.distances
      (round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
    values
      ('$$ || :'marked_round_id' || $$', '30', 70, 6, 13, 'a1000000-0000-0000-0000-000000000001')$$,
  '23514',
  null,
  'arrows_per_end=13（上限超過）はCHECK制約で拒否される'
);

-- ============================================================
-- イベントログ（round_events/distance_events/shot_events）
-- ============================================================

insert into auth.users (id) values ('90000000-0000-0000-0000-000000000001'); -- 所有者

set local role authenticated;
select set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000001', true);

select create_round(
  '90000000-0000-0000-0000-000000000010', '90000000-0000-0000-0000-000000000011',
  'Event Log Round', current_date, 'outdoor', 'recurve',
  '[{"distance_event_id":"90000000-0000-0000-0000-000000000012","id":"90000000-0000-0000-0000-000000000013","position_key":"a","distance":70,"is_marked":true,"total_ends":6,"arrows_per_end":6,"target_face_id":"a1000000-0000-0000-0000-000000000001"}]'::jsonb
);

select results_eq(
  $$select type, name from round_events where round_id = '90000000-0000-0000-0000-000000000011'$$,
  $$values ('CREATED'::text, 'Event Log Round'::text)$$,
  'create_roundはround_eventsにCREATEDのイベントを記録する'
);

select results_eq(
  $$select type, position_key from distance_events where distance_id = '90000000-0000-0000-0000-000000000013'$$,
  $$values ('CREATED'::text, 'a'::text)$$,
  'create_roundは初期距離についてdistance_eventsにCREATEDのイベントを記録する'
);

select update_round(
  '90000000-0000-0000-0000-000000000014', '90000000-0000-0000-0000-000000000011',
  '{"name":"Renamed Event Log Round"}'::jsonb
);

select results_eq(
  $$select type from round_events where round_id = '90000000-0000-0000-0000-000000000011' order by seq$$,
  $$values ('CREATED'::text), ('UPDATED'::text)$$,
  'round_eventsはCREATED→UPDATEDの順に並ぶ'
);

-- 削除済みのラウンドの距離への矢の記録は、距離が削除済みでなくても効かない。
select disable_round('90000000-0000-0000-0000-000000000018', '90000000-0000-0000-0000-000000000011');

select results_eq(
  $$select record_shots(jsonb_build_array(jsonb_build_object('shot_event_id', gen_random_uuid(), 'distance_id', '90000000-0000-0000-0000-000000000013', 'end_number', 2, 'shot_number', 1, 'score_str', 'X', 'score_int', 10, 'shooter_number', 1))) -> 0 ->> 'reason'$$,
  $$values ('DISABLED'::text)$$,
  '削除済みのラウンド配下への矢記録はDISABLEDで効かない'
);

select create_round(
  '90000000-0000-0000-0000-000000000020', '90000000-0000-0000-0000-000000000021',
  'Shot Event Order Round', current_date, 'outdoor', 'recurve',
  '[{"distance_event_id":"90000000-0000-0000-0000-000000000027","id":"90000000-0000-0000-0000-000000000028","position_key":"a","distance":50,"is_marked":true,"total_ends":6,"arrows_per_end":6,"target_face_id":"a1000000-0000-0000-0000-000000000001"}]'::jsonb
);

select record_shots(jsonb_build_array(jsonb_build_object('shot_event_id', '90000000-0000-0000-0000-000000000026', 'distance_id', '90000000-0000-0000-0000-000000000028', 'end_number', 6, 'shot_number', 2, 'score_str', 'X', 'score_int', 10, 'shooter_number', 1)));

select clear_shots(jsonb_build_array(jsonb_build_object('shot_event_id', '90000000-0000-0000-0000-000000000029', 'distance_id', '90000000-0000-0000-0000-000000000028', 'end_number', 6, 'shot_number', 2)));

select record_shots(jsonb_build_array(jsonb_build_object('shot_event_id', '90000000-0000-0000-0000-00000000002a', 'distance_id', '90000000-0000-0000-0000-000000000028', 'end_number', 6, 'shot_number', 2, 'score_str', '9', 'score_int', 9, 'shooter_number', 1)));

select results_eq(
  $$select type, end_number from shot_events where distance_id = '90000000-0000-0000-0000-000000000028' and end_number = 6 and shot_number = 2 order by seq$$,
  $$values ('RECORDED'::text, 6::bigint), ('CLEARED'::text, 6::bigint), ('RECORDED'::text, 6::bigint)$$,
  '記録・取り消し・再記録はマスごとの順序を保って追記され、取り消しにも行のエンドを写す'
);

-- 近射の種類と射数、距離の入力方式と小計の変更履歴(rounds/aggregate-input)
select create_round(
  p_round_event_id => '90000000-0000-0000-0000-000000000030', p_id => '90000000-0000-0000-0000-000000000031',
  p_name => 'Blank Bale Round', p_date => current_date, p_format => 'outdoor', p_bow_type => 'recurve',
  p_distances => '[]'::jsonb, p_mode => 'blank_bale'
);

select results_eq(
  $$select type, mode, arrow_count::text from round_events where round_id = '90000000-0000-0000-0000-000000000031'$$,
  $$values ('CREATED'::text, 'blank_bale'::text, '0'::text)$$,
  '近射の作成はround_eventsの作成の行に種類と射数0を記録する'
);

select update_round(
  '90000000-0000-0000-0000-000000000032', '90000000-0000-0000-0000-000000000031',
  '{"arrow_count":25}'::jsonb
);

select results_eq(
  $$select 'arrow_count' = any(set_fields), arrow_count::text from round_events
    where round_id = '90000000-0000-0000-0000-000000000031' and type = 'UPDATED'$$,
  $$values (true, '25'::text)$$,
  '射数の更新はround_eventsの設定の行のset_fieldsにarrow_countを含め、値25を記録する'
);

select create_distance(
  p_distance_event_id => '90000000-0000-0000-0000-000000000033', p_id => '90000000-0000-0000-0000-000000000034',
  p_round_id => '90000000-0000-0000-0000-000000000021', p_position_key => 'b', p_distance => 30,
  p_total_ends => 6, p_arrows_per_end => 6, p_target_face_id => 'a1000000-0000-0000-0000-000000000001',
  p_is_marked => true, p_mode => 'total'
);

select results_eq(
  $$select type, mode from distance_events where distance_id = '90000000-0000-0000-0000-000000000034'$$,
  $$values ('CREATED'::text, 'total'::text)$$,
  '小計入力の距離の作成はdistance_eventsの作成の行に入力方式を記録する'
);

select create_distance(
  p_distance_event_id => '90000000-0000-0000-0000-000000000035', p_id => '90000000-0000-0000-0000-000000000036',
  p_round_id => '90000000-0000-0000-0000-000000000021', p_position_key => 'c', p_distance => 30,
  p_total_ends => 6, p_arrows_per_end => 6, p_target_face_id => 'a1000000-0000-0000-0000-000000000001',
  p_is_marked => true
);

select update_distance(
  '90000000-0000-0000-0000-000000000037', '90000000-0000-0000-0000-000000000036',
  '{"mode":"total"}'::jsonb
);

select update_distance(
  '90000000-0000-0000-0000-000000000038', '90000000-0000-0000-0000-000000000036',
  '{"total":100}'::jsonb
);

select results_eq(
  $$select case when 'mode' = any(set_fields) then 'mode=' || mode end,
      case when 'total' = any(set_fields) then 'total=' || total::text end
    from distance_events where distance_id = '90000000-0000-0000-0000-000000000036' and type = 'UPDATED' order by seq$$,
  $$values ('mode=total'::text, null::text), (null::text, 'total=100'::text)$$,
  '入力方式と小計を別の操作で変えると、各変更の行のset_fieldsがそれぞれmodeとtotalを含み、値を記録する'
);

select * from finish();

rollback;
