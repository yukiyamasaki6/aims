-- RLS・GRANTの「テーブル × 操作 × アクター」マトリクステスト。
-- 現在の挙動を期待値表として固定し、ポリシーやGRANTの変更を表の差分として見えるようにする。
-- 個別のテーブルの意図は各テーブルのテストファイルで確認し、このファイルは全体の一覧性を担う。
--
-- 実行結果は 'rows:N'（SELECTで見える行数、UPDATE/DELETEの影響行数、INSERT成功は1）か
-- 'error:SQLSTATE'（権限不足・RLS違反など）に正規化する。
-- rows:0 はRLSのUSING句で対象行が見えず、静かに0件になったことを表す。
-- error:42501 はGRANT不足（permission denied）とRLSのWITH CHECK違反の両方を表す。
-- どちらで拒否されたかは、後段のテーブル権限の期待値表（anon・authenticated × 権限）で固定する。
-- 書き込みポリシーのない操作はGRANTも付けず、行を見る前にpermission deniedで拒否する。
--
-- アクター
--   numberless_owner / numbered_owner_teammate / owner_teammate / non_owner_teammate / no_uid / anon: ラウンド系。numberless_ownerは対象ラウンドの番号を持たない所有者、
--     numbered_owner_teammateは番号を持つ所有者と同じチームのメンバー、owner_teammateは番号を持たない所有者とだけ同じチームのメンバー、
--     non_owner_teammateは対象ラウンドの所有者でない利用者とだけ同じチームのメンバー(同じチームに所有者はいない)、
--     no_uidは利用者IDの無いauthenticated。対象ラウンドには番号を持つ所有者と、番号を持たない所有者と、どの所有者も持たない番号の矢を置く。
--   team_admin / team_member / other_team_admin / no_uid / anon: チーム系。順に、対象のチームの管理者、
--     管理者でないメンバー、別のチームの管理者、利用者IDの無いauthenticated。
--   owner / other / anon: 所有者系。ownerは対象行の所有者、otherは別のauthenticatedユーザー
--   self / other / no_uid / anon: users。selfは対象行の本人、otherはチームもラウンドも共にしない利用者
--     sync_generation(全体で1行)も同じアクターで、どのauthenticatedも同じ行を読む。
-- INSERTは所有者（owner）または対象ラウンドに属する新規行を追加する文で、アクターだけを切り替える。

begin;

select plan(23);

-- fixture: 各アクターに対応するユーザーと、検証対象の行を用意する。
-- 接続ロール（RLS対象外）で直接INSERTする。
-- 検証ケースはすべてサブトランザクション内で実行して巻き戻すため、fixtureはケース間で共有しても壊れない。
insert into auth.users (id) values
  ('b0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000003'),
  ('b0000000-0000-0000-0000-000000000004'),
  ('b0000000-0000-0000-0000-000000000005'),
  ('b0000000-0000-0000-0000-000000000006'),
  ('b0000000-0000-0000-0000-000000000007'),
  ('b0000000-0000-0000-0000-000000000008'),
  ('b0000000-0000-0000-0000-000000000009'),
  ('b0000000-0000-0000-0000-00000000000a'),
  ('b0000000-0000-0000-0000-00000000000b'),
  ('b0000000-0000-0000-0000-00000000000c');

-- handle_new_userで自動生成されるpublic.usersを消し、INSERTが成功し得る状態のidを作る。
delete from public.users where id = 'b0000000-0000-0000-0000-000000000004';

insert into public.target_faces (id, placement, size, format, bow_type)
values ('b0000000-0000-0000-0000-000000000010', 'single', 80, 'outdoor', array['recurve']);

insert into public.target_face_spots (id, target_face_id, center_x, center_y)
values ('b0000000-0000-0000-0000-000000000011', 'b0000000-0000-0000-0000-000000000010', 0, 0);

insert into public.target_face_rings (id, spot_id, radius, color, z_index, score_str, score_int)
values ('b0000000-0000-0000-0000-000000000012', 'b0000000-0000-0000-0000-000000000011', 1, '#ffffff', 1, 'X', 10);

insert into public.preset_rounds (id, owner_id, name, format, bow_type)
values ('b0000000-0000-0000-0000-000000000013', 'b0000000-0000-0000-0000-000000000001', 'Matrix Preset', 'outdoor', 'recurve');

insert into public.preset_distances (id, preset_id, distance, total_ends, arrows_per_end, target_face_id, position_key)
values ('b0000000-0000-0000-0000-000000000014', 'b0000000-0000-0000-0000-000000000013', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'a');

insert into public.rounds (id, name, date, format, bow_type)
values ('b0000000-0000-0000-0000-000000000020', 'Matrix Round', current_date, 'outdoor', 'recurve');

insert into public.round_owners (round_id, user_id, shooter_number) values
  ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000001', 1),
  ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000002', null);

insert into public.round_owner_events (event_id, round_id, user_id, author_id, type, shooter_number)
values ('b0000000-0000-0000-0000-000000000033', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000005', 'ADDED', 1);

-- 番号を持つ所有者のチーム、番号を持たない所有者のチーム、対象ラウンドの所有者がいないチーム。チーム系の対象は最初のチームで、2つ目の所有者は別のチームの所有者である。
insert into public.teams (id, name) values
  ('b0000000-0000-0000-0000-000000000040', 'Matrix Team'),
  ('b0000000-0000-0000-0000-000000000041', 'Other Team'),
  ('b0000000-0000-0000-0000-000000000043', 'No Round Owner Team');
insert into public.team_members (team_id, user_id, role) values
  ('b0000000-0000-0000-0000-000000000040', 'b0000000-0000-0000-0000-000000000008', 'admin'),
  ('b0000000-0000-0000-0000-000000000040', 'b0000000-0000-0000-0000-000000000009', 'member'),
  ('b0000000-0000-0000-0000-000000000040', 'b0000000-0000-0000-0000-000000000001', 'member'),
  ('b0000000-0000-0000-0000-000000000040', 'b0000000-0000-0000-0000-000000000003', 'member'),
  ('b0000000-0000-0000-0000-000000000041', 'b0000000-0000-0000-0000-00000000000a', 'admin'),
  ('b0000000-0000-0000-0000-000000000041', 'b0000000-0000-0000-0000-000000000002', 'member'),
  ('b0000000-0000-0000-0000-000000000041', 'b0000000-0000-0000-0000-000000000007', 'member'),
  ('b0000000-0000-0000-0000-000000000043', 'b0000000-0000-0000-0000-00000000000c', 'admin'),
  ('b0000000-0000-0000-0000-000000000043', 'b0000000-0000-0000-0000-00000000000b', 'member');
insert into public.team_invites (team_id, code) values
  ('b0000000-0000-0000-0000-000000000040', 'RlsMatrixCode001');

-- 同期の世代は全体で1行のため、ローカルのDBに行があっても置き直す。
insert into public.sync_generation (generation) values ('b0000000-0000-0000-0000-000000000042')
on conflict (id) do update set generation = excluded.generation;

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values ('b0000000-0000-0000-0000-000000000021', 'b0000000-0000-0000-0000-000000000020', 'a', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001');

insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 1, 1, 2, 'X', 10);

insert into public.round_events (event_id, round_id, type, author_id, revision, name, date, format, bow_type)
values ('b0000000-0000-0000-0000-000000000030', 'b0000000-0000-0000-0000-000000000020', 'CREATED', 'b0000000-0000-0000-0000-000000000005', 1, 'Matrix Round', current_date, 'outdoor', 'recurve');

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, revision, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id)
values ('b0000000-0000-0000-0000-000000000031', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'CREATED', 'b0000000-0000-0000-0000-000000000005', 1, 'a', 70, true, 6, 6, 'a1000000-0000-0000-0000-000000000001');

insert into public.shot_events (event_id, round_id, distance_id, type, author_id, revision, end_number, shot_number, shooter_number, score_str, score_int, set_fields)
values ('b0000000-0000-0000-0000-000000000032', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'RECORDED', 'b0000000-0000-0000-0000-000000000005', 1, 1, 1, 2, 'X', 10, array['score', 'shooter_number']);

-- 検証対象のDBロール（target）と、権限を持っていてよい内部ロール（internal）。
-- PUBLICの権限は、targetの各ロールへの実効権限として実測側に現れるため、内部ロールとして許容する。
create temp table rls_role (role_name text primary key, kind text not null check (kind in ('target', 'internal')));
insert into rls_role (role_name, kind) values
  ('anon', 'target'),
  ('authenticated', 'target'),
  ('postgres', 'internal'),
  ('PUBLIC', 'internal');

-- アクター名 → 接続ロールとauth.uid()。anonはuidを持たない。
-- adminは検証SQLの妥当性確認用で、テーブルには対応付けない。
create temp table rls_actor (actor text primary key, db_role text not null references rls_role, uid uuid);
insert into rls_actor (actor, db_role, uid) values
  ('numberless_owner', 'authenticated', 'b0000000-0000-0000-0000-000000000002'),
  ('numbered_owner_teammate', 'authenticated', 'b0000000-0000-0000-0000-000000000003'),
  ('owner_teammate', 'authenticated', 'b0000000-0000-0000-0000-000000000007'),
  ('non_owner_teammate', 'authenticated', 'b0000000-0000-0000-0000-00000000000b'),
  ('team_admin', 'authenticated', 'b0000000-0000-0000-0000-000000000008'),
  ('team_member', 'authenticated', 'b0000000-0000-0000-0000-000000000009'),
  ('other_team_admin', 'authenticated', 'b0000000-0000-0000-0000-00000000000a'),
  ('no_uid', 'authenticated', null),
  ('owner', 'authenticated', 'b0000000-0000-0000-0000-000000000001'),
  ('other', 'authenticated', 'b0000000-0000-0000-0000-000000000003'),
  ('self', 'authenticated', 'b0000000-0000-0000-0000-000000000006'),
  ('anon', 'anon', null),
  ('admin', 'postgres', null);

-- テーブルごとのアクター集合。
create temp table rls_table_actor (tbl text, actor text references rls_actor, primary key (tbl, actor));
insert into rls_table_actor (tbl, actor)
select t.tbl, a.actor
from (values
  ('rounds', 'round'), ('distances', 'round'), ('shots', 'round'), ('round_owners', 'round'),
  ('round_events', 'round'), ('distance_events', 'round'), ('shot_events', 'round'), ('round_owner_events', 'round'),
  ('teams', 'team'), ('team_members', 'team'), ('team_invites', 'team'),
  ('target_faces', 'owner'), ('target_face_spots', 'owner'), ('target_face_rings', 'owner'),
  ('preset_rounds', 'owner'), ('preset_distances', 'owner'),
  ('users', 'self'), ('sync_generation', 'self')
) as t(tbl, kind)
join (values
  ('round', 'numberless_owner'), ('round', 'numbered_owner_teammate'), ('round', 'owner_teammate'), ('round', 'non_owner_teammate'), ('round', 'no_uid'), ('round', 'anon'),
  ('team', 'team_admin'), ('team', 'team_member'), ('team', 'other_team_admin'), ('team', 'no_uid'), ('team', 'anon'),
  ('owner', 'owner'), ('owner', 'other'), ('owner', 'anon'),
  ('self', 'self'), ('self', 'other'), ('self', 'no_uid'), ('self', 'anon')
) as a(kind, actor) using (kind);

-- 操作ごとのSQL。アクターに依らず同じ文を実行し、結果の違いだけをアクター差として観測する。
-- SELECT/UPDATE/DELETEはfixtureの行、INSERTはfixtureの所有者・ラウンドに属する新規行を対象にする。
create temp table rls_stmt (tbl text, op text, stmt text, primary key (tbl, op));
insert into rls_stmt (tbl, op, stmt) values
  ('sync_generation', 'select', $q$select 1 from public.sync_generation where generation = 'b0000000-0000-0000-0000-000000000042'$q$),
  ('sync_generation', 'insert', $q$insert into public.sync_generation (id, generation) values (true, 'b0000000-0000-0000-0000-000000000090')$q$),
  ('sync_generation', 'update', $q$update public.sync_generation set generation = 'b0000000-0000-0000-0000-000000000090'$q$),
  ('sync_generation', 'delete', $q$delete from public.sync_generation$q$),
  ('users', 'select', $q$select 1 from public.users where id = 'b0000000-0000-0000-0000-000000000006'$q$),
  ('users', 'insert', $q$insert into public.users (id) values ('b0000000-0000-0000-0000-000000000004')$q$),
  ('users', 'update', $q$update public.users set name = 'changed' where id = 'b0000000-0000-0000-0000-000000000006'$q$),
  ('users', 'delete', $q$delete from public.users where id = 'b0000000-0000-0000-0000-000000000006'$q$),

  ('target_faces', 'select', $q$select 1 from public.target_faces where id = 'b0000000-0000-0000-0000-000000000010'$q$),
  ('target_faces', 'insert', $q$insert into public.target_faces (id, placement, size, format, bow_type) values ('b0000000-0000-0000-0000-000000000090', 'single', 80, 'outdoor', array['recurve'])$q$),
  ('target_faces', 'update', $q$update public.target_faces set placement = 'vertical' where id = 'b0000000-0000-0000-0000-000000000010'$q$),
  ('target_faces', 'delete', $q$delete from public.target_faces where id = 'b0000000-0000-0000-0000-000000000010'$q$),

  ('target_face_spots', 'select', $q$select 1 from public.target_face_spots where id = 'b0000000-0000-0000-0000-000000000011'$q$),
  ('target_face_spots', 'insert', $q$insert into public.target_face_spots (id, target_face_id, center_x, center_y) values ('b0000000-0000-0000-0000-000000000091', 'b0000000-0000-0000-0000-000000000010', 1, 1)$q$),
  ('target_face_spots', 'update', $q$update public.target_face_spots set center_x = 1 where id = 'b0000000-0000-0000-0000-000000000011'$q$),
  ('target_face_spots', 'delete', $q$delete from public.target_face_spots where id = 'b0000000-0000-0000-0000-000000000011'$q$),

  ('target_face_rings', 'select', $q$select 1 from public.target_face_rings where id = 'b0000000-0000-0000-0000-000000000012'$q$),
  ('target_face_rings', 'insert', $q$insert into public.target_face_rings (id, spot_id, radius, color, z_index, score_str, score_int) values ('b0000000-0000-0000-0000-000000000092', 'b0000000-0000-0000-0000-000000000011', 2, '#000000', 2, '9', 9)$q$),
  ('target_face_rings', 'update', $q$update public.target_face_rings set color = '#111111' where id = 'b0000000-0000-0000-0000-000000000012'$q$),
  ('target_face_rings', 'delete', $q$delete from public.target_face_rings where id = 'b0000000-0000-0000-0000-000000000012'$q$),

  ('preset_rounds', 'select', $q$select 1 from public.preset_rounds where id = 'b0000000-0000-0000-0000-000000000013'$q$),
  ('preset_rounds', 'insert', $q$insert into public.preset_rounds (id, owner_id, name, format, bow_type) values ('b0000000-0000-0000-0000-000000000093', 'b0000000-0000-0000-0000-000000000001', 'New Preset', 'outdoor', 'recurve')$q$),
  ('preset_rounds', 'update', $q$update public.preset_rounds set name = 'changed' where id = 'b0000000-0000-0000-0000-000000000013'$q$),
  ('preset_rounds', 'delete', $q$delete from public.preset_rounds where id = 'b0000000-0000-0000-0000-000000000013'$q$),

  ('preset_distances', 'select', $q$select 1 from public.preset_distances where id = 'b0000000-0000-0000-0000-000000000014'$q$),
  ('preset_distances', 'insert', $q$insert into public.preset_distances (id, preset_id, distance, total_ends, arrows_per_end, target_face_id, position_key) values ('b0000000-0000-0000-0000-000000000094', 'b0000000-0000-0000-0000-000000000013', 50, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'b')$q$),
  ('preset_distances', 'update', $q$update public.preset_distances set distance = 50 where id = 'b0000000-0000-0000-0000-000000000014'$q$),
  ('preset_distances', 'delete', $q$delete from public.preset_distances where id = 'b0000000-0000-0000-0000-000000000014'$q$),

  ('rounds', 'select', $q$select 1 from public.rounds where id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('rounds', 'insert', $q$insert into public.rounds (id, name, date, format, bow_type) values ('b0000000-0000-0000-0000-000000000095', 'New Round', current_date, 'outdoor', 'recurve')$q$),
  ('rounds', 'update', $q$update public.rounds set name = 'changed' where id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('rounds', 'delete', $q$delete from public.rounds where id = 'b0000000-0000-0000-0000-000000000020'$q$),

  ('distances', 'select', $q$select 1 from public.distances where id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('distances', 'insert', $q$insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id) values ('b0000000-0000-0000-0000-000000000096', 'b0000000-0000-0000-0000-000000000020', 'b', 50, 6, 6, 'a1000000-0000-0000-0000-000000000001')$q$),
  ('distances', 'update', $q$update public.distances set distance = 50 where id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('distances', 'delete', $q$delete from public.distances where id = 'b0000000-0000-0000-0000-000000000021'$q$),

  ('shots', 'select', $q$select 1 from public.shots where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('shots', 'insert', $q$insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 2, 1, 2, '9', 9)$q$),
  ('shots', 'update', $q$update public.shots set score_int = 0 where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('shots', 'delete', $q$delete from public.shots where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$),

  ('round_owners', 'select', $q$select 1 from public.round_owners where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('round_owners', 'insert', $q$insert into public.round_owners (round_id, user_id) values ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000003')$q$),
  ('round_owners', 'update', $q$update public.round_owners set updated_at = now() where user_id = 'b0000000-0000-0000-0000-000000000002'$q$),
  ('round_owners', 'delete', $q$delete from public.round_owners where user_id = 'b0000000-0000-0000-0000-000000000002'$q$),

  ('round_owner_events', 'select', $q$select 1 from public.round_owner_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('round_owner_events', 'insert', $q$insert into public.round_owner_events (event_id, round_id, user_id, author_id, type) values ('b0000000-0000-0000-0000-00000000009b', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000005', 'ADDED')$q$),
  ('round_owner_events', 'update', $q$update public.round_owner_events set shooter_number = 2 where event_id = 'b0000000-0000-0000-0000-000000000033'$q$),
  ('round_owner_events', 'delete', $q$delete from public.round_owner_events where event_id = 'b0000000-0000-0000-0000-000000000033'$q$),

  ('teams', 'select', $q$select 1 from public.teams where id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('teams', 'insert', $q$insert into public.teams (id, name) values ('b0000000-0000-0000-0000-000000000042', 'New Team')$q$),
  ('teams', 'update', $q$update public.teams set name = 'changed' where id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('teams', 'delete', $q$delete from public.teams where id = 'b0000000-0000-0000-0000-000000000040'$q$),

  ('team_members', 'select', $q$select 1 from public.team_members where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_members', 'insert', $q$insert into public.team_members (team_id, user_id) values ('b0000000-0000-0000-0000-000000000040', 'b0000000-0000-0000-0000-00000000000a')$q$),
  ('team_members', 'update', $q$update public.team_members set role = 'admin' where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_members', 'delete', $q$delete from public.team_members where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),

  ('team_invites', 'select', $q$select 1 from public.team_invites where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_invites', 'insert', $q$insert into public.team_invites (team_id, code) values ('b0000000-0000-0000-0000-000000000041', 'RlsMatrixCode002')$q$),
  ('team_invites', 'update', $q$update public.team_invites set code = 'RlsMatrixCode003' where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_invites', 'delete', $q$delete from public.team_invites where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),

  ('round_events', 'select', $q$select 1 from public.round_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('round_events', 'insert', $q$insert into public.round_events (event_id, round_id, type, author_id, revision, name, date, format, bow_type, set_fields) values ('b0000000-0000-0000-0000-000000000098', 'b0000000-0000-0000-0000-000000000020', 'UPDATED', 'b0000000-0000-0000-0000-000000000005', 2, 'Matrix Round', current_date, 'outdoor', 'recurve', array['name', 'date', 'format', 'bow_type'])$q$),
  ('round_events', 'update', $q$update public.round_events set name = 'changed' where event_id = 'b0000000-0000-0000-0000-000000000030'$q$),
  ('round_events', 'delete', $q$delete from public.round_events where event_id = 'b0000000-0000-0000-0000-000000000030'$q$),

  ('distance_events', 'select', $q$select 1 from public.distance_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('distance_events', 'insert', $q$insert into public.distance_events (event_id, round_id, distance_id, type, author_id, revision, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, set_fields) values ('b0000000-0000-0000-0000-000000000099', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'UPDATED', 'b0000000-0000-0000-0000-000000000005', 2, 'a', 50, true, 6, 6, 'a1000000-0000-0000-0000-000000000001', array['distance', 'is_marked', 'total_ends', 'arrows_per_end', 'target_face_id'])$q$),
  ('distance_events', 'update', $q$update public.distance_events set distance = 50 where event_id = 'b0000000-0000-0000-0000-000000000031'$q$),
  ('distance_events', 'delete', $q$delete from public.distance_events where event_id = 'b0000000-0000-0000-0000-000000000031'$q$),

  ('shot_events', 'select', $q$select 1 from public.shot_events where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('shot_events', 'insert', $q$insert into public.shot_events (event_id, round_id, distance_id, type, author_id, revision, end_number, shot_number, shooter_number, score_str, score_int, set_fields) values ('b0000000-0000-0000-0000-00000000009a', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'RECORDED', 'b0000000-0000-0000-0000-000000000005', 2, 1, 1, 2, '9', 9, array['score', 'shooter_number'])$q$),
  ('shot_events', 'update', $q$update public.shot_events set score_int = 0 where event_id = 'b0000000-0000-0000-0000-000000000032'$q$),
  ('shot_events', 'delete', $q$delete from public.shot_events where event_id = 'b0000000-0000-0000-0000-000000000032'$q$);

-- ラウンドとチームの表は、直接のTRUNCATEも実行する。
insert into rls_stmt (tbl, op, stmt)
select t, 'truncate', format('truncate public.%I', t)
from unnest(array[
  'rounds', 'distances', 'shots', 'round_owners', 'round_events', 'distance_events', 'shot_events',
  'round_owner_events', 'teams', 'team_members', 'team_invites'
]) as t;

-- 1ケースを指定アクターで実行し、'rows:N' か 'error:SQLSTATE' に正規化して返す。
-- 成功時も意図的な例外で巻き戻すため、ケースの副作用はfixtureに残らない。
create function pg_temp.rls_run(p_actor text, p_stmt text) returns text
language plpgsql
as $$
declare
  v_role text;
  v_uid uuid;
  v_rows bigint;
begin
  select db_role, uid into strict v_role, v_uid from rls_actor where actor = p_actor;
  begin
    perform set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
    execute format('set local role %I', v_role);
    execute p_stmt;
    get diagnostics v_rows = row_count;
    raise exception using errcode = 'ZZ001', message = 'rows:' || v_rows;
  exception
    when sqlstate 'ZZ001' then
      return sqlerrm;
    when others then
      return 'error:' || sqlstate;
  end;
end;
$$;

create temp table rls_actual as
select s.tbl, s.op, a.actor, pg_temp.rls_run(a.actor, s.stmt) as result
from rls_stmt s
join rls_table_actor a using (tbl);

-- ============================================================
-- 期待値表: テーブル × 操作 × アクター
-- ============================================================

create temp table rls_expected (
  tbl text, op text, actor text, expected text,
  primary key (tbl, op, actor)
);
insert into rls_expected (tbl, op, actor, expected) values
  ('sync_generation',    'select',  'self',       'rows:1'),
  ('sync_generation',    'select',  'other',      'rows:1'),
  ('sync_generation',    'select',  'no_uid',     'rows:1'),
  ('sync_generation',    'select',  'anon',       'error:42501'),
  ('sync_generation',    'insert',  'self',       'error:42501'),
  ('sync_generation',    'insert',  'other',      'error:42501'),
  ('sync_generation',    'insert',  'no_uid',     'error:42501'),
  ('sync_generation',    'insert',  'anon',       'error:42501'),
  ('sync_generation',    'update',  'self',       'error:42501'),
  ('sync_generation',    'update',  'other',      'error:42501'),
  ('sync_generation',    'update',  'no_uid',     'error:42501'),
  ('sync_generation',    'update',  'anon',       'error:42501'),
  ('sync_generation',    'delete',  'self',       'error:42501'),
  ('sync_generation',    'delete',  'other',      'error:42501'),
  ('sync_generation',    'delete',  'no_uid',     'error:42501'),
  ('sync_generation',    'delete',  'anon',       'error:42501'),
  ('users',              'select',  'self',        'rows:1'),
  ('users',              'select',  'other',       'rows:1'),
  ('users',              'select',  'no_uid',      'rows:1'),
  ('users',              'select',  'anon',        'error:42501'),
  ('users',              'insert',  'self',        'error:42501'),
  ('users',              'insert',  'other',       'error:42501'),
  ('users',              'insert',  'no_uid',      'error:42501'),
  ('users',              'insert',  'anon',        'error:42501'),
  ('users',              'update',  'self',        'rows:1'),
  ('users',              'update',  'other',       'rows:0'),
  ('users',              'update',  'no_uid',      'rows:0'),
  ('users',              'update',  'anon',        'error:42501'),
  ('users',              'delete',  'self',        'error:42501'),
  ('users',              'delete',  'other',       'error:42501'),
  ('users',              'delete',  'no_uid',      'error:42501'),
  ('users',              'delete',  'anon',        'error:42501'),
  ('target_faces',       'select',  'owner',       'rows:1'),
  ('target_faces',       'select',  'other',       'rows:1'),
  ('target_faces',       'select',  'anon',        'error:42501'),
  ('target_faces',       'insert',  'owner',       'error:42501'),
  ('target_faces',       'insert',  'other',       'error:42501'),
  ('target_faces',       'insert',  'anon',        'error:42501'),
  ('target_faces',       'update',  'owner',       'error:42501'),
  ('target_faces',       'update',  'other',       'error:42501'),
  ('target_faces',       'update',  'anon',        'error:42501'),
  ('target_faces',       'delete',  'owner',       'error:42501'),
  ('target_faces',       'delete',  'other',       'error:42501'),
  ('target_faces',       'delete',  'anon',        'error:42501'),
  ('target_face_spots',  'select',  'owner',       'rows:1'),
  ('target_face_spots',  'select',  'other',       'rows:1'),
  ('target_face_spots',  'select',  'anon',        'error:42501'),
  ('target_face_spots',  'insert',  'owner',       'error:42501'),
  ('target_face_spots',  'insert',  'other',       'error:42501'),
  ('target_face_spots',  'insert',  'anon',        'error:42501'),
  ('target_face_spots',  'update',  'owner',       'error:42501'),
  ('target_face_spots',  'update',  'other',       'error:42501'),
  ('target_face_spots',  'update',  'anon',        'error:42501'),
  ('target_face_spots',  'delete',  'owner',       'error:42501'),
  ('target_face_spots',  'delete',  'other',       'error:42501'),
  ('target_face_spots',  'delete',  'anon',        'error:42501'),
  ('target_face_rings',  'select',  'owner',       'rows:1'),
  ('target_face_rings',  'select',  'other',       'rows:1'),
  ('target_face_rings',  'select',  'anon',        'error:42501'),
  ('target_face_rings',  'insert',  'owner',       'error:42501'),
  ('target_face_rings',  'insert',  'other',       'error:42501'),
  ('target_face_rings',  'insert',  'anon',        'error:42501'),
  ('target_face_rings',  'update',  'owner',       'error:42501'),
  ('target_face_rings',  'update',  'other',       'error:42501'),
  ('target_face_rings',  'update',  'anon',        'error:42501'),
  ('target_face_rings',  'delete',  'owner',       'error:42501'),
  ('target_face_rings',  'delete',  'other',       'error:42501'),
  ('target_face_rings',  'delete',  'anon',        'error:42501'),
  ('preset_rounds',      'select',  'owner',       'rows:1'),
  ('preset_rounds',      'select',  'other',       'rows:0'),
  ('preset_rounds',      'select',  'anon',        'error:42501'),
  ('preset_rounds',      'insert',  'owner',       'rows:1'),
  ('preset_rounds',      'insert',  'other',       'error:42501'),
  ('preset_rounds',      'insert',  'anon',        'error:42501'),
  ('preset_rounds',      'update',  'owner',       'error:42501'),
  ('preset_rounds',      'update',  'other',       'error:42501'),
  ('preset_rounds',      'update',  'anon',        'error:42501'),
  ('preset_rounds',      'delete',  'owner',       'rows:1'),
  ('preset_rounds',      'delete',  'other',       'rows:0'),
  ('preset_rounds',      'delete',  'anon',        'error:42501'),
  ('preset_distances',   'select',  'owner',       'rows:1'),
  ('preset_distances',   'select',  'other',       'rows:0'),
  ('preset_distances',   'select',  'anon',        'error:42501'),
  ('preset_distances',   'insert',  'owner',       'rows:1'),
  ('preset_distances',   'insert',  'other',       'error:42501'),
  ('preset_distances',   'insert',  'anon',        'error:42501'),
  ('preset_distances',   'update',  'owner',       'error:42501'),
  ('preset_distances',   'update',  'other',       'error:42501'),
  ('preset_distances',   'update',  'anon',        'error:42501'),
  ('preset_distances',   'delete',  'owner',       'error:42501'),
  ('preset_distances',   'delete',  'other',       'error:42501'),
  ('preset_distances',   'delete',  'anon',        'error:42501')
;

-- ラウンドとチームの表は、読める利用者のSELECTの行数を指定する。anonのSELECTと全ての利用者の直接の書き込みは権限の拒否である。
insert into rls_expected (tbl, op, actor, expected)
select a.tbl, o.op, a.actor,
  case when o.op = 'select' and a.actor <> 'anon' then 'rows:' || coalesce(r.n, 0) else 'error:42501' end
from rls_table_actor a
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate')) as o(op)
left join (values
  ('rounds', 'numberless_owner', 1), ('rounds', 'numbered_owner_teammate', 1), ('rounds', 'owner_teammate', 1),
  ('round_owners', 'numberless_owner', 2), ('round_owners', 'numbered_owner_teammate', 2), ('round_owners', 'owner_teammate', 2),
  ('distances', 'numberless_owner', 1), ('distances', 'numbered_owner_teammate', 1), ('distances', 'owner_teammate', 1),
  ('shots', 'numberless_owner', 1), ('shots', 'numbered_owner_teammate', 1), ('shots', 'owner_teammate', 1),
  ('round_events', 'numberless_owner', 1), ('round_events', 'numbered_owner_teammate', 1), ('round_events', 'owner_teammate', 1),
  ('distance_events', 'numberless_owner', 1), ('distance_events', 'numbered_owner_teammate', 1), ('distance_events', 'owner_teammate', 1),
  ('shot_events', 'numberless_owner', 1), ('shot_events', 'numbered_owner_teammate', 1), ('shot_events', 'owner_teammate', 1),
  ('round_owner_events', 'numberless_owner', 1), ('round_owner_events', 'numbered_owner_teammate', 1), ('round_owner_events', 'owner_teammate', 1),
  ('teams', 'team_admin', 1), ('teams', 'team_member', 1),
  ('team_members', 'team_admin', 4), ('team_members', 'team_member', 4),
  ('team_invites', 'team_admin', 1)
) as r(tbl, actor, n) on (r.tbl, r.actor) = (a.tbl, a.actor)
where a.tbl in (
  'rounds', 'distances', 'shots', 'round_owners', 'round_events', 'distance_events', 'shot_events',
  'round_owner_events', 'teams', 'team_members', 'team_invites'
);

select is_empty(
  $$select coalesce(a.tbl, e.tbl) as tbl, coalesce(a.op, e.op) as op, coalesce(a.actor, e.actor) as actor,
      a.result as actual, e.expected
    from rls_actual a
    full join rls_expected e on (a.tbl, a.op, a.actor) = (e.tbl, e.op, e.actor)
    where a.result is distinct from e.expected$$,
  'RLSマトリクスの実測が期待値表と全件一致する'
);

-- 検証対象ロール（anon・authenticated）と内部ロール以外に、publicのテーブルへのDML権限が付いていない。
-- anon・authenticatedのテーブル権限は、下のテーブル権限の期待値表がPUBLIC経由の実効権限を含めて固定する。
-- ここは、期待値表に現れない別のロールへDML権限が付くことを検出する。
-- service_roleの権限は検証対象外とし、DML権限が付いていないことだけを確認する。
select is_empty(
  $$select c.relname as tbl, g.role_name, a.privilege_type
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and a.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
      and g.role_name not in (select role_name from rls_role)$$,
  'publicの全テーブルのDML権限は、検証対象ロールと内部ロールにしか付いていない'
);

-- ============================================================
-- テーブル権限: テーブル × ロール × 権限
-- ============================================================
-- RLSを通らない権限（TRUNCATE, REFERENCES, TRIGGERなど）と、ポリシーのない操作のDML権限は付けない。
-- anonには何も付けず、authenticatedにはSELECTと、書き込みポリシーのある操作のDMLだけを付ける。
-- has_table_privilegeはPUBLIC経由を含む実効権限を返す。
-- 対象はテーブル(r, p)に加えて、同じテーブル権限でPostgRESTへ公開され得るview(v)・materialized view(m)・foreign table(f)とする。
-- シーケンス(S)は別の権限体系（USAGE/SELECT/UPDATE）でテーブル権限の対象外のため含めない。

create temp table rls_priv_spec (
  tbl text, role_name text references rls_role,
  p_select boolean, p_insert boolean, p_update boolean, p_delete boolean,
  p_truncate boolean, p_references boolean, p_trigger boolean,
  primary key (tbl, role_name)
);
insert into rls_priv_spec (tbl, role_name, p_select, p_insert, p_update, p_delete, p_truncate, p_references, p_trigger) values
  ('sync_generation',   'anon',          false, false, false, false, false, false, false),
  ('sync_generation',   'authenticated', false, false, false, false, false, false, false),
  ('users',             'anon',          false, false, false, false, false, false, false),
  ('users',             'authenticated', false, false, true,  false, false, false, false),
  ('target_faces',      'anon',          false, false, false, false, false, false, false),
  ('target_faces',      'authenticated', true,  false, false, false, false, false, false),
  ('target_face_spots', 'anon',          false, false, false, false, false, false, false),
  ('target_face_spots', 'authenticated', true,  false, false, false, false, false, false),
  ('target_face_rings', 'anon',          false, false, false, false, false, false, false),
  ('target_face_rings', 'authenticated', true,  false, false, false, false, false, false),
  ('preset_rounds',     'anon',          false, false, false, false, false, false, false),
  ('preset_rounds',     'authenticated', true,  true,  false, true,  false, false, false),
  ('preset_distances',  'anon',          false, false, false, false, false, false, false),
  ('preset_distances',  'authenticated', true,  true,  false, false, false, false, false),
  ('rounds',            'anon',          false, false, false, false, false, false, false),
  ('rounds',            'authenticated', true,  false, false, false, false, false, false),
  ('distances',         'anon',          false, false, false, false, false, false, false),
  ('distances',         'authenticated', true,  false, false, false, false, false, false),
  ('shots',             'anon',          false, false, false, false, false, false, false),
  ('shots',             'authenticated', true,  false, false, false, false, false, false),
  ('round_owners',       'anon',          false, false, false, false, false, false, false),
  ('round_owners',       'authenticated', true,  false, false, false, false, false, false),
  ('teams',             'anon',          false, false, false, false, false, false, false),
  ('teams',             'authenticated', true,  false, false, false, false, false, false),
  ('team_members',      'anon',          false, false, false, false, false, false, false),
  ('team_members',      'authenticated', true,  false, false, false, false, false, false),
  ('team_invites', 'anon',          false, false, false, false, false, false, false),
  ('team_invites', 'authenticated', true,  false, false, false, false, false, false),
  ('round_owner_events',   'anon',          false, false, false, false, false, false, false),
  ('round_owner_events',   'authenticated', true,  false, false, false, false, false, false),
  ('round_events',      'anon',          false, false, false, false, false, false, false),
  ('round_events',      'authenticated', true,  false, false, false, false, false, false),
  ('distance_events',   'anon',          false, false, false, false, false, false, false),
  ('distance_events',   'authenticated', true,  false, false, false, false, false, false),
  ('shot_events',       'anon',          false, false, false, false, false, false, false),
  ('shot_events',       'authenticated', true,  false, false, false, false, false, false);

create temp table rls_priv_expected as
select s.tbl, s.role_name, p.priv, p.allowed
from rls_priv_spec s
cross join lateral (values
  ('select', s.p_select), ('insert', s.p_insert), ('update', s.p_update), ('delete', s.p_delete),
  ('truncate', s.p_truncate), ('references', s.p_references), ('trigger', s.p_trigger)
) as p(priv, allowed);

-- 実測は、後でテーブルを作る検証より前に確定させる（作成したテーブルが実測に混ざらないようにする）。
create temp table rls_priv_actual as
select c.relname as tbl, r.role_name, p.priv,
  has_table_privilege(r.role_name, c.oid, p.priv) as allowed
from pg_class c
cross join (select role_name from rls_role where kind = 'target') as r
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f');

select is_empty(
  $$select coalesce(a.tbl, e.tbl) as tbl, coalesce(a.role_name, e.role_name) as role_name,
      coalesce(a.priv, e.priv) as priv, a.allowed as actual, e.allowed as expected
    from rls_priv_actual a
    full join rls_priv_expected e on (a.tbl, a.role_name, a.priv) = (e.tbl, e.role_name, e.priv)
    where a.allowed is distinct from e.allowed$$,
  'publicの全テーブル × anon/authenticated × 7権限の実効権限が期待値表と全件一致する'
);

-- 上の表が扱う7権限以外（MAINTAINなど）や、GRANT OPTIONが、anon・authenticated・PUBLICに付いていない。
select is_empty(
  $$select c.relname as tbl, g.role_name, a.privilege_type, a.is_grantable
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and g.role_name in ('anon', 'authenticated', 'PUBLIC')
      and (a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
        or a.is_grantable)$$,
  'anon・authenticated・PUBLICに、権限表の対象外の権限とGRANT OPTIONが付いていない'
);

-- has_table_privilegeはテーブル単位の権限だけを判定するため、列単位の権限は別に確認する。
-- 列単位の権限は、usersのidとnameと、sync_generationのgenerationの、authenticatedへのSELECTだけである。
select set_eq(
  $$select c.relname::text collate "default", a.attname::text collate "default",
      case when x.grantee = 0 then 'PUBLIC' else x.grantee::regrole::text end collate "default", x.privilege_type::text collate "default", x.is_grantable
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    cross join lateral aclexplode(a.attacl) x
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and a.attnum > 0 and not a.attisdropped$$,
  $$values
    ('users', 'id', 'authenticated', 'SELECT', false),
    ('users', 'name', 'authenticated', 'SELECT', false),
    ('sync_generation', 'generation', 'authenticated', 'SELECT', false)$$,
  'publicの列単位の権限は、usersのidとnameと、sync_generationのgenerationの、authenticatedへのSELECTだけである'
);

-- usersの列ごとの実効権限は、テーブル単位の権限を含めて固定する。
select set_eq(
  $$select a.attname::text collate "default", r.role_name, p.priv, has_column_privilege(r.role_name, a.attrelid, a.attnum, p.priv)
    from pg_attribute a
    cross join (select role_name from rls_role where kind = 'target') as r
    cross join (values ('select'), ('insert'), ('update'), ('references')) as p(priv)
    where a.attrelid = 'public.users'::regclass and a.attnum > 0 and not a.attisdropped$$,
  $$select c.col, r.role_name, p.priv,
      r.role_name = 'authenticated' and (p.priv = 'update' or (p.priv = 'select' and c.col in ('id', 'name')))
    from (values ('id'), ('name'), ('created_at'), ('updated_at')) as c(col)
    cross join (values ('anon'), ('authenticated')) as r(role_name)
    cross join (values ('select'), ('insert'), ('update'), ('references')) as p(priv)$$,
  'usersの列 × anon/authenticated × 4権限の実効権限が期待値表と全件一致する'
);

-- ============================================================
-- 関数の実行権限: 関数 × ロール
-- ============================================================

create temp view rls_fn_actual as
select
  'public.' || p.proname || '(' || coalesce((
    select string_agg(format_type(t.typ, null), ',' order by t.ord)
    from unnest(p.proargtypes::oid[]) with ordinality as t(typ, ord)
  ), '') || ')' as signature,
  r.role_name,
  has_function_privilege(r.role_name, p.oid, 'execute') as can_execute
from pg_proc p
cross join (select role_name from rls_role where kind = 'target') as r
where p.pronamespace = 'public'::regnamespace;

-- 期待値の方針:
--   RPC、アカウント削除（delete_account）、履歴の取得（rounds_list、distances_list）と出力の読取（rounds_export、distances_export）と、それらが読むラウンドの条件の関数（history_rounds）、一括の取得の関数（owned_rounds）、SELECTポリシーのヘルパー（can_read_round、readable_round_ids、owned_round_ids、is_team_member、is_team_admin）: authenticatedだけtrue。anonはfalse。
--   distance_config_over_limit: SECURITY INVOKERのsave_round_as_presetが呼ぶ純関数のため、authenticatedだけtrue。anonはfalse。
--   purge_account: 復元の手順（recovery/mechanism.md）だけが所有者のpostgresで呼ぶ内部関数のため、どちらもfalse。
--   is_round_editor、shot_fits、own_round_owner_additions: RPC（SECURITY DEFINER）の内部だけが呼ぶため、どちらもfalse。
--   ensure_email_identity: authenticatedだけtrue。anonはfalse（メールの手段の作成は呼び出した本人だけ）。
--   トリガー関数（handle_new_user, set_updated_at, keep_email_identity, require_round_owner, keep_user_name, require_team_admin）: EXECUTEはCREATE TRIGGERの時点で検査されるため、どちらもfalse。
-- 新しい関数を追加したら、PUBLICからREVOKEし、この表に行を追加する。
create temp table rls_fn_expected (
  signature text, role_name text, can_execute boolean,
  primary key (signature, role_name)
);
insert into rls_fn_expected (signature, role_name, can_execute) values
  ('public.add_round_owner(uuid,uuid)', 'anon', false),
  ('public.add_round_owner(uuid,uuid)', 'authenticated', true),
  ('public.can_read_round(uuid)', 'anon', false),
  ('public.can_read_round(uuid)', 'authenticated', true),
  ('public.clear_shots(jsonb)', 'anon', false),
  ('public.clear_shots(jsonb)', 'authenticated', true),
  ('public.create_distance(uuid,uuid,uuid,text,bigint,bigint,bigint,uuid,boolean)', 'anon', false),
  ('public.create_distance(uuid,uuid,uuid,text,bigint,bigint,bigint,uuid,boolean)', 'authenticated', true),
  ('public.create_round(uuid,uuid,text,date,text,text,jsonb)', 'anon', false),
  ('public.create_round(uuid,uuid,text,date,text,text,jsonb)', 'authenticated', true),
  ('public.create_team(uuid,text)', 'anon', false),
  ('public.create_team(uuid,text)', 'authenticated', true),
  ('public.delete_account(uuid)', 'anon', false),
  ('public.delete_account(uuid)', 'authenticated', true),
  ('public.delete_team(uuid)', 'anon', false),
  ('public.delete_team(uuid)', 'authenticated', true),
  ('public.delete_team_invite_code(uuid)', 'anon', false),
  ('public.delete_team_invite_code(uuid)', 'authenticated', true),
  ('public.disable_distance(uuid,uuid)', 'anon', false),
  ('public.disable_distance(uuid,uuid)', 'authenticated', true),
  ('public.disable_round(uuid,uuid)', 'anon', false),
  ('public.disable_round(uuid,uuid)', 'authenticated', true),
  ('public.distance_config_over_limit(numeric,numeric,numeric)', 'anon', false),
  ('public.distance_config_over_limit(numeric,numeric,numeric)', 'authenticated', true),
  ('public.distances_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', 'anon', false),
  ('public.distances_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', 'authenticated', true),
  ('public.distances_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', 'anon', false),
  ('public.distances_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', 'authenticated', true),
  ('public.email_otp_access_token_hook(jsonb)', 'anon', false),
  ('public.email_otp_access_token_hook(jsonb)', 'authenticated', false),
  ('public.ensure_email_identity()', 'anon', false),
  ('public.ensure_email_identity()', 'authenticated', true),
  ('public.handle_new_user()', 'anon', false),
  ('public.handle_new_user()', 'authenticated', false),
  ('public.history_rounds(text,text,date,date,jsonb,uuid[])', 'anon', false),
  ('public.history_rounds(text,text,date,date,jsonb,uuid[])', 'authenticated', true),
  ('public.is_round_editor(uuid)', 'anon', false),
  ('public.is_round_editor(uuid)', 'authenticated', false),
  ('public.is_team_member(uuid)', 'anon', false),
  ('public.is_team_member(uuid)', 'authenticated', true),
  ('public.is_team_admin(uuid)', 'anon', false),
  ('public.is_team_admin(uuid)', 'authenticated', true),
  ('public.issue_team_invite_code(uuid)', 'anon', false),
  ('public.issue_team_invite_code(uuid)', 'authenticated', true),
  ('public.join_team(text)', 'anon', false),
  ('public.join_team(text)', 'authenticated', true),
  ('public.keep_email_identity()', 'anon', false),
  ('public.keep_email_identity()', 'authenticated', false),
  ('public.keep_user_name()', 'anon', false),
  ('public.keep_user_name()', 'authenticated', false),
  ('public.leave_round(uuid)', 'anon', false),
  ('public.leave_round(uuid)', 'authenticated', true),
  ('public.cancel_round_owner_addition(uuid,uuid)', 'anon', false),
  ('public.cancel_round_owner_addition(uuid,uuid)', 'authenticated', true),
  ('public.cancellable_round_owner_ids(uuid)', 'anon', false),
  ('public.cancellable_round_owner_ids(uuid)', 'authenticated', true),
  ('public.own_round_owner_additions(uuid)', 'anon', false),
  ('public.own_round_owner_additions(uuid)', 'authenticated', false),
  ('public.set_round_owner_number(uuid,uuid,jsonb)', 'anon', false),
  ('public.set_round_owner_number(uuid,uuid,jsonb)', 'authenticated', true),
  ('public.owned_round_ids()', 'anon', false),
  ('public.owned_round_ids()', 'authenticated', true),
  ('public.owned_rounds(uuid[])', 'anon', false),
  ('public.owned_rounds(uuid[])', 'authenticated', true),
  ('public.purge_account(uuid)', 'anon', false),
  ('public.purge_account(uuid)', 'authenticated', false),
  ('public.readable_round_ids()', 'anon', false),
  ('public.readable_round_ids()', 'authenticated', true),
  ('public.record_shots(jsonb)', 'anon', false),
  ('public.record_shots(jsonb)', 'authenticated', true),
  ('public.remove_team_member(uuid,uuid)', 'anon', false),
  ('public.remove_team_member(uuid,uuid)', 'authenticated', true),
  ('public.rename_team(uuid,text)', 'anon', false),
  ('public.rename_team(uuid,text)', 'authenticated', true),
  ('public.require_round_owner()', 'anon', false),
  ('public.require_round_owner()', 'authenticated', false),
  ('public.require_team_admin()', 'anon', false),
  ('public.require_team_admin()', 'authenticated', false),
  ('public.rounds_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,uuid[])', 'anon', false),
  ('public.rounds_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,uuid[])', 'authenticated', true),
  ('public.rounds_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,uuid[])', 'anon', false),
  ('public.rounds_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,uuid[])', 'authenticated', true),
  ('public.save_round_as_preset(text,text,text,jsonb)', 'anon', false),
  ('public.save_round_as_preset(text,text,text,jsonb)', 'authenticated', true),
  ('public.set_team_member_role(uuid,uuid,text)', 'anon', false),
  ('public.set_team_member_role(uuid,uuid,text)', 'authenticated', true),
  ('public.set_updated_at()', 'anon', false),
  ('public.set_updated_at()', 'authenticated', false),
  ('public.shot_fits(uuid,bigint,bigint,bigint,bigint,text,bigint)', 'anon', false),
  ('public.shot_fits(uuid,bigint,bigint,bigint,bigint,text,bigint)', 'authenticated', false),
  ('public.update_distance(uuid,uuid,jsonb)', 'anon', false),
  ('public.update_distance(uuid,uuid,jsonb)', 'authenticated', true),
  ('public.update_round(uuid,uuid,jsonb)', 'anon', false),
  ('public.update_round(uuid,uuid,jsonb)', 'authenticated', true)
;

select is_empty(
  $$select coalesce(a.signature, e.signature) as signature, coalesce(a.role_name, e.role_name) as role_name,
      a.can_execute as actual, e.can_execute as expected
    from rls_fn_actual a
    full join rls_fn_expected e on (a.signature, a.role_name) = (e.signature, e.role_name)
    where a.can_execute is distinct from e.can_execute$$,
  'publicスキーマの全関数 × anon/authenticatedの実行権限が期待値表と全件一致する'
);

-- ============================================================
-- 関数の属性: 所有者、射手の番号、チームの関数
-- ============================================================
-- SECURITY DEFINERはトリガー関数以外に求める。purge_accountの属性はdelete_account.sqlで固定している。

create temp table rls_fn_attribute (signature text primary key, needs_definer boolean not null);
insert into rls_fn_attribute (signature, needs_definer) values
  ('public.add_round_owner(uuid,uuid)', true),
  ('public.can_read_round(uuid)', true),
  ('public.clear_shots(jsonb)', true),
  ('public.create_distance(uuid,uuid,uuid,text,bigint,bigint,bigint,uuid,boolean)', true),
  ('public.create_round(uuid,uuid,text,date,text,text,jsonb)', true),
  ('public.create_team(uuid,text)', true),
  ('public.delete_team(uuid)', true),
  ('public.delete_team_invite_code(uuid)', true),
  ('public.disable_distance(uuid,uuid)', true),
  ('public.disable_round(uuid,uuid)', true),
  ('public.is_round_editor(uuid)', true),
  ('public.is_team_member(uuid)', true),
  ('public.is_team_admin(uuid)', true),
  ('public.issue_team_invite_code(uuid)', true),
  ('public.join_team(text)', true),
  ('public.keep_user_name()', false),
  ('public.leave_round(uuid)', true),
  ('public.cancel_round_owner_addition(uuid,uuid)', true),
  ('public.cancellable_round_owner_ids(uuid)', true),
  ('public.own_round_owner_additions(uuid)', true),
  ('public.set_round_owner_number(uuid,uuid,jsonb)', true),
  ('public.distances_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', true),
  ('public.distances_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,jsonb,uuid[])', true),
  ('public.history_rounds(text,text,date,date,jsonb,uuid[])', true),
  ('public.owned_round_ids()', true),
  ('public.rounds_export(text,text,text,text,uuid[],integer,date,date,bigint,bigint,jsonb,uuid[])', true),
  ('public.rounds_list(text,text,text,text,uuid,integer,date,date,bigint,bigint,jsonb,uuid[])', true),
  ('public.readable_round_ids()', true),
  ('public.record_shots(jsonb)', true),
  ('public.remove_team_member(uuid,uuid)', true),
  ('public.rename_team(uuid,text)', true),
  ('public.require_round_owner()', false),
  ('public.require_team_admin()', false),
  ('public.set_team_member_role(uuid,uuid,text)', true),
  ('public.update_distance(uuid,uuid,jsonb)', true),
  ('public.update_round(uuid,uuid,jsonb)', true);

select is_empty(
  $$select a.signature, p.prosecdef, p.proowner::regrole::text, p.proconfig
    from rls_fn_attribute a
    join pg_proc p on p.oid = a.signature::regprocedure
    where (a.needs_definer and not p.prosecdef)
      or p.proowner <> 'postgres'::regrole
      or not exists (select 1 from unnest(p.proconfig) as c(v) where c.v like 'search\_path=%')$$,
  '所有者、射手の番号、チーム、履歴の関数は、持ち主がpostgresでsearch_pathを固定し、トリガー関数以外はSECURITY DEFINERである'
);

select is(
  (select jsonb_build_array(p.prosecdef, p.provolatile) from pg_proc p where p.oid = 'public.owned_round_ids()'::regprocedure),
  '[true, "s"]'::jsonb,
  'owned_round_idsは持ち主の権限で動く読取専用（STABLE）である'
);

-- owned_roundsはsearch_pathを固定しない（固定すると問い合わせへ展開されない。owned_rounds.sqlで展開を確かめる）ため、上の属性の表に含めない。
select is(
  (select jsonb_build_array(p.prosecdef, p.provolatile, p.proowner::regrole::text,
     exists (select 1 from unnest(p.proconfig) as c(v) where c.v like 'search\_path=%'))
   from pg_proc p where p.oid = 'public.owned_rounds(uuid[])'::regprocedure),
  '[false, "s", "postgres", false]'::jsonb,
  'owned_roundsは呼んだ利用者の権限で動くSTABLEの関数で、持ち主はpostgresで、search_pathを固定しない'
);

-- ============================================================
-- 非公開スキーマprivateとビューteam_rounds: ロール × 権限
-- ============================================================

select set_eq(
  $$select r.role_name, p.priv,
      case p.object
        when 'schema' then has_schema_privilege(r.role_name, 'private', p.priv)
        else has_table_privilege(r.role_name, 'private.team_rounds', p.priv)
      end
    from (values ('anon'), ('authenticated')) as r(role_name)
    cross join (values
      ('schema', 'usage'), ('schema', 'create'),
      ('view', 'select'), ('view', 'insert'), ('view', 'update'), ('view', 'delete')
    ) as p(object, priv)$$,
  $$select r.role_name, p.priv, r.role_name = 'authenticated' and p.priv in ('usage', 'select')
    from (values ('anon'), ('authenticated')) as r(role_name)
    cross join (values ('usage'), ('create'), ('select'), ('insert'), ('update'), ('delete')) as p(priv)$$,
  'privateスキーマとteam_roundsは、authenticatedのスキーマの利用とビューの読み取りだけを許し、anonには何も許さない'
);

select is(
  (select jsonb_build_array(c.relowner::regrole::text, coalesce('security_barrier=true' = any (c.reloptions), false),
     exists (select 1 from aclexplode(c.relacl) a where a.grantee = 0),
     exists (select 1 from pg_namespace n cross join lateral aclexplode(n.nspacl) a where n.nspname = 'private' and a.grantee = 0))
   from pg_class c where c.oid = 'private.team_rounds'::regclass),
  '["postgres", true, false, false]'::jsonb,
  'team_roundsは持ち主がpostgresのsecurity_barrierのビューで、ビューにもスキーマにもPUBLICの権限が無い'
);

-- 検証対象外のロールに、publicの関数のEXECUTEが付いていない。proaclがnullの関数は既定権限で判定する。
-- PUBLICは上の実測ではanon・authenticatedへの実効権限として現れるため、内部ロールとして許容している。
-- PUBLICのEXECUTEは次の検証で別に禁止する。
select is_empty(
  $$select p.proname, g.role_name
    from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where p.pronamespace = 'public'::regnamespace and a.privilege_type = 'EXECUTE'
      and g.role_name not in (select role_name from rls_role)
      and not (p.proname = 'email_otp_access_token_hook' and g.role_name = 'supabase_auth_admin')$$,
  'publicの全関数のEXECUTEは、検証対象ロールと内部ロールにしか付いていない'
);

-- PUBLICにpublicの全関数のEXECUTEが付いていない。
-- 関数の作成時に自動で付くPUBLICのEXECUTEは、REVOKEし忘れるとanon・authenticatedへの実効権限になる。
-- 新しい関数でREVOKEが漏れた場合は、この検証が落ちる。
select is_empty(
  $$select p.proname
    from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.pronamespace = 'public'::regnamespace and a.privilege_type = 'EXECUTE' and a.grantee = 0$$,
  'publicの全関数にPUBLICのEXECUTEが付いていない'
);

-- ============================================================
-- シーケンス権限: シーケンス × ロール × 権限
-- ============================================================
-- 主キーはUUIDでアプリはシーケンスを使わないため、現在publicのシーケンスは存在せず、期待値表は空である。
-- serial・identityを追加したら、必要な権限だけを付けて期待値表に行を追加する。
-- has_sequence_privilegeはPUBLIC経由を含む実効権限を返す。

create temp table rls_seq_priv_spec (
  seq text, role_name text references rls_role,
  p_usage boolean, p_select boolean, p_update boolean,
  primary key (seq, role_name)
);

create temp table rls_seq_priv_expected as
select s.seq, s.role_name, p.priv, p.allowed
from rls_seq_priv_spec s
cross join lateral (values ('usage', s.p_usage), ('select', s.p_select), ('update', s.p_update)) as p(priv, allowed);

-- 実測は、後でシーケンスを作る検証より前に確定させる（作成したシーケンスが実測に混ざらないようにする）。
create temp table rls_seq_priv_actual as
select c.relname as seq, r.role_name, p.priv,
  has_sequence_privilege(r.role_name, c.oid, p.priv) as allowed
from pg_class c
cross join (select role_name from rls_role where kind = 'target') as r
cross join (values ('usage'), ('select'), ('update')) as p(priv)
where c.relnamespace = 'public'::regnamespace and c.relkind = 'S';

select is_empty(
  $$select coalesce(a.seq, e.seq) as seq, coalesce(a.role_name, e.role_name) as role_name,
      coalesce(a.priv, e.priv) as priv, a.allowed as actual, e.allowed as expected
    from rls_seq_priv_actual a
    full join rls_seq_priv_expected e on (a.seq, a.role_name, a.priv) = (e.seq, e.role_name, e.priv)
    where a.allowed is distinct from e.allowed$$,
  'publicの全シーケンス × anon/authenticated × 3権限の実効権限が期待値表と全件一致する'
);

-- 上の表が扱う3権限以外や、GRANT OPTIONが、anon・authenticated・PUBLICに付いていない。
select is_empty(
  $$select c.relname as seq, g.role_name, a.privilege_type, a.is_grantable
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
      and g.role_name in ('anon', 'authenticated', 'PUBLIC')
      and (a.privilege_type not in ('USAGE', 'SELECT', 'UPDATE') or a.is_grantable)$$,
  'anon・authenticated・PUBLICに、シーケンス権限表の対象外の権限とGRANT OPTIONが付いていない'
);

-- ============================================================
-- 新規テーブル・シーケンスへの自動付与: postgresロールの既定権限
-- ============================================================
-- postgresロールがpublicに作るテーブル・シーケンスにanon・authenticatedへの権限が自動で付かないことを確認する。
-- 他のテーブル・シーケンス単位の検証が終わった後で作成し、最後のrollbackで消える。

create table public.rls_matrix_probe (id int primary key);

select is(
  (select relowner::regrole::text from pg_class where oid = 'public.rls_matrix_probe'::regclass),
  'postgres',
  '検証用テーブルはpostgresロールが作成した（postgresの既定権限を検証している）'
);

select is_empty(
  $$select r.role_name, p.priv
    from (select role_name from rls_role where kind = 'target') r
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where has_table_privilege(r.role_name, 'public.rls_matrix_probe'::regclass, p.priv)$$,
  '新規テーブルにanon・authenticatedの権限が自動で付かない'
);

select is_empty(
  $$select g.role_name, a.privilege_type
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where c.oid = 'public.rls_matrix_probe'::regclass
      and g.role_name in ('anon', 'authenticated', 'PUBLIC')$$,
  '新規テーブルのACLにanon・authenticated・PUBLICが含まれない（MAINTAINなどの権限も付かない）'
);

-- シーケンスの既定権限は、実際に作ったシーケンスの結果に加えて、pg_default_aclの設定そのものでも固定する。
create sequence public.rls_matrix_seq_probe;

select is(
  (select relowner::regrole::text from pg_class where oid = 'public.rls_matrix_seq_probe'::regclass),
  'postgres',
  '検証用シーケンスはpostgresロールが作成した（postgresの既定権限を検証している）'
);

select is_empty(
  $$select r.role_name, p.priv
    from (select role_name from rls_role where kind = 'target') r
    cross join (values ('usage'), ('select'), ('update')) as p(priv)
    where has_sequence_privilege(r.role_name, 'public.rls_matrix_seq_probe'::regclass, p.priv)$$,
  '新規シーケンスにanon・authenticatedの権限が自動で付かない'
);

select is_empty(
  $$select g.role_name, a.privilege_type
    from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where c.oid = 'public.rls_matrix_seq_probe'::regclass
      and g.role_name in ('anon', 'authenticated', 'PUBLIC')$$,
  '新規シーケンスのACLにanon・authenticated・PUBLICが含まれない'
);

select is_empty(
  $$select g.role_name, a.privilege_type
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'S'
      and g.role_name in ('anon', 'authenticated', 'PUBLIC')$$,
  'postgresがpublicに作るシーケンスの既定権限（pg_default_acl）にanon・authenticated・PUBLICが含まれない'
);

select * from finish();

rollback;
