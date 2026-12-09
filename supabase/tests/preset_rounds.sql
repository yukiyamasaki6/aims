-- プリセットの表のうち、rls_matrix.sqlとrpc_matrix.sqlの表に現れない振る舞いと制約を確認する。
--   - 公式のプリセット(owner_idがnull)は作れず、シードした公式のプリセットは誰でも全て読める
--   - 同じチームのメンバーでも、他人の個人プリセットは読めない
--   - preset_distancesの1以上のCHECK制約のうち、save_round_as_presetの行が確かめない制約
-- 表の操作ごとの権限はrls_matrix.sql、save_round_as_presetが当たる制約と上限ちょうどの値はrpc_matrix.sqlで固定している。

begin;

select plan(6);

-- AとBは同じチームのメンバーである。
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into auth.users (id) values ('99999999-9999-9999-9999-999999999999');

insert into public.teams (id, name) values ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'Preset Team');
insert into public.team_members (team_id, user_id, role) values
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '11111111-1111-1111-1111-111111111111', 'admin'),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd', '99999999-9999-9999-9999-999999999999', 'member');

set local role authenticated;

-- User A: 距離構成を1件持つ個人プリセットを作る。
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
insert into public.preset_rounds (id, owner_id, name, format, bow_type)
values ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'My Preset', 'field', 'recurve');
insert into public.preset_distances (preset_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
values ('22222222-2222-2222-2222-222222222222', '1', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001', true);

select throws_like(
  $$insert into public.preset_rounds (owner_id, name, format, bow_type)
    values (null, 'Global attempt', 'outdoor', 'recurve')$$,
  '%row-level security%',
  'クライアントはowner_idをnull（グローバル）にしてプリセットを作成できない'
);

-- preset_distances: distance/arrows_per_endの1以上の整数CHECK制約。
-- total_endsの制約と上限の制約は、rpc_matrix.sqlのsave_round_as_presetの行が確かめる。

select throws_ok(
  $$insert into public.preset_distances
      (preset_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
    values
      ('22222222-2222-2222-2222-222222222222', '10', 0, 6, 6, 'a1000000-0000-0000-0000-000000000001', true)$$,
  '23514',
  null,
  'preset_distances.distance=0はCHECK制約で拒否される'
);

select throws_ok(
  $$insert into public.preset_distances
      (preset_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
    values
      ('22222222-2222-2222-2222-222222222222', '10', 70, 6, 0, 'a1000000-0000-0000-0000-000000000001', true)$$,
  '23514',
  null,
  'preset_distances.arrows_per_end=0はCHECK制約で拒否される'
);

select lives_ok(
  $$insert into public.preset_distances
      (preset_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
    values
      ('22222222-2222-2222-2222-222222222222', '10', 1, 1, 1, 'a1000000-0000-0000-0000-000000000001', true)$$,
  'preset_distancesもdistance/total_ends/arrows_per_endが1（境界値）なら挿入できる'
);

-- User B: 同じチームのメンバー。
select set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', true);
select results_eq(
  $$select
      (select count(*) from public.preset_rounds where id = '22222222-2222-2222-2222-222222222222'),
      (select count(*) from public.preset_distances where preset_id = '22222222-2222-2222-2222-222222222222')$$,
  $$values (0::bigint, 0::bigint)$$,
  '同じチームのメンバーでも、他の射手の個人プリセットとその距離構成は閲覧できない'
);

select results_eq(
  $$select
      (select count(*) from public.preset_rounds where owner_id is null),
      (select count(*) from public.preset_distances d join public.preset_rounds p on p.id = d.preset_id where p.owner_id is null)$$,
  $$values (10::bigint, 18::bigint)$$,
  'シードした公式のプリセット10件とその距離構成18件は、所有者でない利用者も全て閲覧できる'
);

select * from finish();

rollback;
