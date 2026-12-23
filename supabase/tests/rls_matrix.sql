-- RLS・GRANTの「テーブル × 操作 × アクター」マトリクステスト。
-- 現在の挙動を期待値表として固定し、ポリシーやGRANTの変更を表の差分として見えるようにする。
-- 個別のテーブルの意図は各テーブルのテストファイルで確認し、このファイルは全体の一覧性を担う。
--
-- 表の操作は、authenticatedに権限がある操作(SELECTと、書き込みポリシーのある操作)だけを実行する。
-- 権限の無い操作は行を見る前にpermission deniedで拒否されるため、後段のテーブル権限の期待値表（anon・authenticated × 権限）で固定する。
-- 実行結果は 'rows:N'（SELECTで見える行数、UPDATE/DELETEの影響行数、INSERT成功は1）か
-- 'error:SQLSTATE'（RLSのWITH CHECK違反）に正規化する。
-- rows:0 はRLSのUSING句で対象行が見えず、静かに0件になったことを表す。
--
-- アクター(全てauthenticated)
--   numberless_owner / owner_teammate / non_owner_teammate: ラウンド系。numberless_ownerは対象ラウンドの番号を持たない所有者、
--     owner_teammateは番号を持たない所有者とだけ同じチームのメンバー(チームを通した閲覧は番号に依らないため、番号を持つ所有者の仲間は別に置かない)、
--     non_owner_teammateは対象ラウンドの所有者でない利用者とだけ同じチームのメンバー(同じチームに所有者はいない)。
--     対象ラウンドには番号を持つ所有者と、番号を持たない所有者と、どの所有者も持たない番号の矢を置く。
--   team_admin / team_member / other_team_admin: チーム系。順に、対象のチームの管理者、管理者でないメンバー、別のチームの管理者。
--   owner / other: 所有者系。ownerは対象行の所有者、otherは所有者と同じチームの別の利用者
--   self / other: users。selfは対象行の本人、otherはチームもラウンドも共にしない利用者
-- INSERTは所有者（owner）の新規行を追加する文で、アクターだけを切り替える。

begin;

select plan(14);

-- fixture: 各アクターに対応するユーザーと、検証対象の行を用意する。
-- 接続ロール（RLS対象外）で直接INSERTする。
-- 検証ケースはすべてサブトランザクション内で実行して巻き戻すため、fixtureはケース間で共有しても壊れない。
insert into auth.users (id) values
  ('b0000000-0000-0000-0000-000000000001'),
  ('b0000000-0000-0000-0000-000000000002'),
  ('b0000000-0000-0000-0000-000000000003'),
  ('b0000000-0000-0000-0000-000000000005'),
  ('b0000000-0000-0000-0000-000000000006'),
  ('b0000000-0000-0000-0000-000000000007'),
  ('b0000000-0000-0000-0000-000000000008'),
  ('b0000000-0000-0000-0000-000000000009'),
  ('b0000000-0000-0000-0000-00000000000a'),
  ('b0000000-0000-0000-0000-00000000000b'),
  ('b0000000-0000-0000-0000-00000000000c');

update public.users set name='member' where id::text like 'b0000000-%' and id <> 'b0000000-0000-0000-0000-000000000006';

insert into public.target_faces (id, placement, size, format, bow_type)
values ('b0000000-0000-0000-0000-000000000010', 'single', 80, 'outdoor', array['recurve']);

insert into public.target_face_spots (id, target_face_id, center_x, center_y)
values ('b0000000-0000-0000-0000-000000000011', 'b0000000-0000-0000-0000-000000000010', 0, 0);

insert into public.target_face_rings (id, spot_id, radius, color, z_index, score_str, score_int)
values ('b0000000-0000-0000-0000-000000000012', 'b0000000-0000-0000-0000-000000000011', 1, '#ffffff', 1, 'X', 10);

insert into public.preset_rounds (id, owner_id, name, format, bow_type)
values ('b0000000-0000-0000-0000-000000000013', 'b0000000-0000-0000-0000-000000000001', 'Matrix Preset', 'outdoor', 'recurve');

insert into public.preset_distances (id, preset_id, distance, total_ends, arrows_per_end, target_face_id, position_key, is_marked)
values ('b0000000-0000-0000-0000-000000000014', 'b0000000-0000-0000-0000-000000000013', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'a', true);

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

insert into public.round_invites (round_id, code, expires_at) values
  ('b0000000-0000-0000-0000-000000000020', '0123456789AB', now() + interval '1 day');

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values ('b0000000-0000-0000-0000-000000000021', 'b0000000-0000-0000-0000-000000000020', 'a', 70, 6, 6, 'a1000000-0000-0000-0000-000000000001');

insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values ('b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 1, 1, 2, 'X', 10);

insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type)
values ('b0000000-0000-0000-0000-000000000030', 'b0000000-0000-0000-0000-000000000020', 'CREATED', 'b0000000-0000-0000-0000-000000000005', 'Matrix Round', current_date, 'outdoor', 'recurve');

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id)
values ('b0000000-0000-0000-0000-000000000031', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'CREATED', 'b0000000-0000-0000-0000-000000000005', 'a', 70, true, 6, 6, 'a1000000-0000-0000-0000-000000000001');

insert into public.shot_events (event_id, round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, set_fields)
values ('b0000000-0000-0000-0000-000000000032', 'b0000000-0000-0000-0000-000000000020', 'b0000000-0000-0000-0000-000000000021', 'RECORDED', 'b0000000-0000-0000-0000-000000000005', 1, 1, 2, 'X', 10, array['score', 'shooter_number']);

-- 検証対象のDBロール（target）と、権限を持っていてよい内部ロール（internal）。
-- PUBLICの権限は、targetの各ロールへの実効権限として実測側に現れるため、内部ロールとして許容する。
create temp table rls_role (role_name text primary key, kind text not null check (kind in ('target', 'internal')));
insert into rls_role (role_name, kind) values
  ('anon', 'target'),
  ('authenticated', 'target'),
  ('postgres', 'internal'),
  ('PUBLIC', 'internal');

-- アクター名 → auth.uid()。
create temp table rls_actor (actor text primary key, uid uuid not null);
insert into rls_actor (actor, uid) values
  ('numberless_owner', 'b0000000-0000-0000-0000-000000000002'),
  ('owner_teammate', 'b0000000-0000-0000-0000-000000000007'),
  ('non_owner_teammate', 'b0000000-0000-0000-0000-00000000000b'),
  ('team_admin', 'b0000000-0000-0000-0000-000000000008'),
  ('team_member', 'b0000000-0000-0000-0000-000000000009'),
  ('other_team_admin', 'b0000000-0000-0000-0000-00000000000a'),
  ('owner', 'b0000000-0000-0000-0000-000000000001'),
  ('other', 'b0000000-0000-0000-0000-000000000003'),
  ('self', 'b0000000-0000-0000-0000-000000000006');

-- テーブルごとのアクター集合。
create temp table rls_table_actor (tbl text, actor text references rls_actor, primary key (tbl, actor));
insert into rls_table_actor (tbl, actor)
select t.tbl, a.actor
from (values
  ('rounds', 'round'), ('distances', 'round'), ('shots', 'round'), ('round_owners', 'round'),
  ('round_events', 'round'), ('distance_events', 'round'), ('shot_events', 'round'), ('round_owner_events', 'round'),
  ('round_invites', 'invite'), ('teams', 'team'), ('team_members', 'team'), ('team_invites', 'team'),
  ('target_faces', 'owner'), ('target_face_spots', 'owner'), ('target_face_rings', 'owner'),
  ('preset_rounds', 'owner'), ('preset_distances', 'owner'),
  ('users', 'self')
) as t(tbl, kind)
join (values
  ('invite', 'owner'), ('invite', 'numberless_owner'), ('invite', 'owner_teammate'), ('invite', 'non_owner_teammate'), ('invite', 'self'), ('invite', 'other'),
  ('round', 'numberless_owner'), ('round', 'owner_teammate'), ('round', 'non_owner_teammate'),
  ('team', 'team_admin'), ('team', 'team_member'), ('team', 'other_team_admin'),
  ('owner', 'owner'), ('owner', 'other'),
  ('self', 'self'), ('self', 'other')
) as a(kind, actor) using (kind);

-- 操作ごとのSQL。アクターに依らず同じ文を実行し、結果の違いだけをアクター差として観測する。
-- SELECT/UPDATE/DELETEはfixtureの行、INSERTはfixtureの所有者に属する新規行を対象にする。
create temp table rls_stmt (tbl text, op text, stmt text, primary key (tbl, op));
insert into rls_stmt (tbl, op, stmt) values
  ('round_invites', 'select', $q$select 1 from public.round_invites where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('users', 'select', $q$select 1 from public.users where id = 'b0000000-0000-0000-0000-000000000006'$q$),
  ('users', 'update', $q$update public.users set name = 'changed' where id = 'b0000000-0000-0000-0000-000000000006'$q$),

  ('target_faces', 'select', $q$select 1 from public.target_faces where id = 'b0000000-0000-0000-0000-000000000010'$q$),
  ('target_face_spots', 'select', $q$select 1 from public.target_face_spots where id = 'b0000000-0000-0000-0000-000000000011'$q$),
  ('target_face_rings', 'select', $q$select 1 from public.target_face_rings where id = 'b0000000-0000-0000-0000-000000000012'$q$),

  ('preset_rounds', 'select', $q$select 1 from public.preset_rounds where id = 'b0000000-0000-0000-0000-000000000013'$q$),
  ('preset_rounds', 'insert', $q$insert into public.preset_rounds (id, owner_id, name, format, bow_type) values ('b0000000-0000-0000-0000-000000000093', 'b0000000-0000-0000-0000-000000000001', 'New Preset', 'outdoor', 'recurve')$q$),
  ('preset_rounds', 'delete', $q$delete from public.preset_rounds where id = 'b0000000-0000-0000-0000-000000000013'$q$),

  ('preset_distances', 'select', $q$select 1 from public.preset_distances where id = 'b0000000-0000-0000-0000-000000000014'$q$),
  ('preset_distances', 'insert', $q$insert into public.preset_distances (id, preset_id, distance, total_ends, arrows_per_end, target_face_id, position_key, is_marked) values ('b0000000-0000-0000-0000-000000000094', 'b0000000-0000-0000-0000-000000000013', 50, 6, 6, 'a1000000-0000-0000-0000-000000000001', 'b', true)$q$),

  ('rounds', 'select', $q$select 1 from public.rounds where id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('distances', 'select', $q$select 1 from public.distances where id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('shots', 'select', $q$select 1 from public.shots where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$),
  ('round_owners', 'select', $q$select 1 from public.round_owners where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('round_owner_events', 'select', $q$select 1 from public.round_owner_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('teams', 'select', $q$select 1 from public.teams where id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_members', 'select', $q$select 1 from public.team_members where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('team_invites', 'select', $q$select 1 from public.team_invites where team_id = 'b0000000-0000-0000-0000-000000000040'$q$),
  ('round_events', 'select', $q$select 1 from public.round_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('distance_events', 'select', $q$select 1 from public.distance_events where round_id = 'b0000000-0000-0000-0000-000000000020'$q$),
  ('shot_events', 'select', $q$select 1 from public.shot_events where distance_id = 'b0000000-0000-0000-0000-000000000021'$q$);

-- 1ケースを指定アクターで実行し、'rows:N' か 'error:SQLSTATE' に正規化して返す。
-- 成功時も意図的な例外で巻き戻すため、ケースの副作用はfixtureに残らない。
create function pg_temp.rls_run(p_actor text, p_stmt text) returns text
language plpgsql
as $$
declare
  v_uid uuid;
  v_rows bigint;
begin
  select uid into strict v_uid from rls_actor where actor = p_actor;
  begin
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    set local role authenticated;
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
  ('users',              'select',  'self',        'rows:1'),
  ('users',              'select',  'other',       'rows:1'),
  ('users',              'update',  'self',        'rows:1'),
  ('users',              'update',  'other',       'rows:0'),
  ('target_faces',       'select',  'owner',       'rows:1'),
  ('target_faces',       'select',  'other',       'rows:1'),
  ('target_face_spots',  'select',  'owner',       'rows:1'),
  ('target_face_spots',  'select',  'other',       'rows:1'),
  ('target_face_rings',  'select',  'owner',       'rows:1'),
  ('target_face_rings',  'select',  'other',       'rows:1'),
  ('preset_rounds',      'select',  'owner',       'rows:1'),
  ('preset_rounds',      'select',  'other',       'rows:0'),
  ('preset_rounds',      'insert',  'owner',       'rows:1'),
  ('preset_rounds',      'insert',  'other',       'error:42501'),
  ('preset_rounds',      'delete',  'owner',       'rows:1'),
  ('preset_rounds',      'delete',  'other',       'rows:0'),
  ('preset_distances',   'select',  'owner',       'rows:1'),
  ('preset_distances',   'select',  'other',       'rows:0'),
  ('preset_distances',   'insert',  'owner',       'rows:1'),
  ('preset_distances',   'insert',  'other',       'error:42501')
;

-- ラウンドとチームの表は、SELECTで見える行数を指定する。書き込みはRPCだけが行うため、直接の書き込みの権限は無い。
insert into rls_expected (tbl, op, actor, expected)
select a.tbl, 'select', a.actor, 'rows:' || coalesce(r.n, 0)
from rls_table_actor a
left join (values
  ('round_invites', 'owner', 1), ('round_invites', 'numberless_owner', 1),
  ('rounds', 'numberless_owner', 1), ('rounds', 'owner_teammate', 1),
  ('round_owners', 'numberless_owner', 2), ('round_owners', 'owner_teammate', 2),
  ('distances', 'numberless_owner', 1), ('distances', 'owner_teammate', 1),
  ('shots', 'numberless_owner', 1), ('shots', 'owner_teammate', 1),
  ('round_events', 'numberless_owner', 1), ('round_events', 'owner_teammate', 1),
  ('distance_events', 'numberless_owner', 1), ('distance_events', 'owner_teammate', 1),
  ('shot_events', 'numberless_owner', 1), ('shot_events', 'owner_teammate', 1),
  ('round_owner_events', 'numberless_owner', 1), ('round_owner_events', 'owner_teammate', 1),
  ('teams', 'team_admin', 1), ('teams', 'team_member', 1),
  ('team_members', 'team_admin', 4), ('team_members', 'team_member', 4),
  ('team_invites', 'team_admin', 1)
) as r(tbl, actor, n) on (r.tbl, r.actor) = (a.tbl, a.actor)
where a.tbl in (
  'round_invites', 'rounds', 'distances', 'shots', 'round_owners', 'round_events', 'distance_events', 'shot_events',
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
  ('round_invites', 'anon', false, false, false, false, false, false, false),
  ('round_invites', 'authenticated', true, false, false, false, false, false, false),
  ('users',             'anon',          false, false, false, false, false, false, false),
  ('users',             'authenticated', false, false, false, false, false, false, false),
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
-- 列単位の権限は、usersのidとnameの、authenticatedへのSELECTと、nameのUPDATEだけである。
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
    ('users', 'name', 'authenticated', 'UPDATE', false)$$,
  'publicの列単位の権限は、usersのidとnameの、authenticatedへのSELECTと、nameのUPDATEだけである'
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
--   RPC、アカウント削除（delete_account）、履歴の取得（rounds_list、distances_list）と出力の読取（rounds_export）、一括の取得の関数（owned_rounds）、SELECTポリシーのヘルパー（owned_round_ids、is_team_member、is_team_admin）: authenticatedだけtrue。anonはfalse。
--   history_rounds: 履歴の取得と出力の関数（SECURITY DEFINER）の内部だけが呼ぶため、どちらもfalse。
--   purge_account: 復元の手順（recovery/mechanism.md）だけが所有者のpostgresで呼ぶ内部関数のため、どちらもfalse。
--   is_round_editor、shot_fits、distance_config_over_limit、distance_subtotal、distance_total_limit: RPC（SECURITY DEFINER）の内部だけが呼ぶため、どちらもfalse。
--   ensure_email_identity: authenticatedだけtrue。anonはfalse（メールの手段の作成は呼び出した本人だけ）。
--   トリガー関数（handle_new_user, set_updated_at, keep_email_identity, require_round_owner, keep_user_name, require_team_admin）: EXECUTEはCREATE TRIGGERの時点で検査されるため、どちらもfalse。
-- 新しい関数を追加したら、PUBLICからREVOKEし、この表に行を追加する。
create temp table rls_fn_expected (
  signature text, role_name text, can_execute boolean,
  primary key (signature, role_name)
);
insert into rls_fn_expected (signature, role_name, can_execute) values
  ('public.issue_round_invite_code(uuid,integer)', 'anon', false),
  ('public.issue_round_invite_code(uuid,integer)', 'authenticated', true),
  ('public.delete_round_invite_code(uuid)', 'anon', false),
  ('public.delete_round_invite_code(uuid)', 'authenticated', true),
  ('public.join_round(text)', 'anon', false),
  ('public.join_round(text)', 'authenticated', true),
  ('public.lookup_team_invite(text)', 'anon', false),
  ('public.lookup_team_invite(text)', 'authenticated', true),
  ('public.lookup_round_invite(text)', 'anon', false),
  ('public.lookup_round_invite(text)', 'authenticated', true),

  ('public.clear_shots(jsonb)', 'anon', false),
  ('public.clear_shots(jsonb)', 'authenticated', true),
  ('public.create_distance(uuid,uuid,uuid,text,bigint,bigint,bigint,uuid,boolean,text)', 'anon', false),
  ('public.create_distance(uuid,uuid,uuid,text,bigint,bigint,bigint,uuid,boolean,text)', 'authenticated', true),
  ('public.create_round(uuid,uuid,text,date,text,text,jsonb,text)', 'anon', false),
  ('public.create_round(uuid,uuid,text,date,text,text,jsonb,text)', 'authenticated', true),
  ('public.create_team(text)', 'anon', false),
  ('public.create_team(text)', 'authenticated', true),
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
  ('public.distance_config_over_limit(numeric,numeric,numeric)', 'authenticated', false),
  ('public.distance_subtotal(uuid,bigint)', 'anon', false),
  ('public.distance_subtotal(uuid,bigint)', 'authenticated', false),
  ('public.distance_total_limit(uuid,bigint,bigint)', 'anon', false),
  ('public.distance_total_limit(uuid,bigint,bigint)', 'authenticated', false),
  ('public.distances_list(uuid[],text,text,text,text,jsonb,integer,date,date,jsonb,text,text,text)', 'anon', false),
  ('public.distances_list(uuid[],text,text,text,text,jsonb,integer,date,date,jsonb,text,text,text)', 'authenticated', true),
  ('public.email_otp_access_token_hook(jsonb)', 'anon', false),
  ('public.email_otp_access_token_hook(jsonb)', 'authenticated', false),
  ('public.ensure_email_identity()', 'anon', false),
  ('public.ensure_email_identity()', 'authenticated', true),
  ('public.handle_new_user()', 'anon', false),
  ('public.handle_new_user()', 'authenticated', false),
  ('public.history_rounds(text,text,date,date,jsonb,uuid[],text,text,text)', 'anon', false),
  ('public.history_rounds(text,text,date,date,jsonb,uuid[],text,text,text)', 'authenticated', false),
  ('public.is_round_editor(uuid)', 'anon', false),
  ('public.is_round_editor(uuid)', 'authenticated', false),
  ('public.is_team_member(uuid)', 'anon', false),
  ('public.is_team_member(uuid)', 'authenticated', true),
  ('public.is_team_admin(uuid)', 'anon', false),
  ('public.is_team_admin(uuid)', 'authenticated', true),
  ('public.issue_team_invite_code(uuid,integer)', 'anon', false),
  ('public.issue_team_invite_code(uuid,integer)', 'authenticated', true),
  ('public.join_team(text)', 'anon', false),
  ('public.join_team(text)', 'authenticated', true),
  ('public.keep_email_identity()', 'anon', false),
  ('public.keep_email_identity()', 'authenticated', false),
  ('public.keep_user_name()', 'anon', false),
  ('public.keep_user_name()', 'authenticated', false),
  ('public.leave_round(uuid)', 'anon', false),
  ('public.leave_round(uuid)', 'authenticated', true),
  ('public.split_round(uuid)', 'anon', false),
  ('public.split_round(uuid)', 'authenticated', true),
  ('public.set_round_owner_number(uuid,uuid,bigint)', 'anon', false),
  ('public.set_round_owner_number(uuid,uuid,bigint)', 'authenticated', true),
  ('public.owned_round_ids()', 'anon', false),
  ('public.owned_round_ids()', 'authenticated', true),
  ('public.owned_rounds(uuid[])', 'anon', false),
  ('public.owned_rounds(uuid[])', 'authenticated', true),
  ('public.purge_account(uuid)', 'anon', false),
  ('public.purge_account(uuid)', 'authenticated', false),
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
  ('public.rounds_export(uuid[],text,text,text,text,uuid[],integer,date,date,jsonb,text,text,text)', 'anon', false),
  ('public.rounds_export(uuid[],text,text,text,text,uuid[],integer,date,date,jsonb,text,text,text)', 'authenticated', true),
  ('public.rounds_list(uuid[],text,text,text,text,jsonb,integer,date,date,jsonb,text,text,text)', 'anon', false),
  ('public.rounds_list(uuid[],text,text,text,text,jsonb,integer,date,date,jsonb,text,text,text)', 'authenticated', true),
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
-- 関数の属性
-- ============================================================

select is_empty(
  $$select p.oid::regprocedure::text, p.proowner::regrole::text, p.proconfig
    from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef
      and (p.proowner <> 'postgres'::regrole
        or not exists (select 1 from unnest(p.proconfig) as c(v) where c.v like 'search\_path=%'))$$,
  '持ち主の権限で動く関数は、全て持ち主がpostgresで、search_pathを固定する'
);

select is(
  (select jsonb_build_array(p.prosecdef, p.provolatile) from pg_proc p where p.oid = 'public.owned_round_ids()'::regprocedure),
  '[true, "s"]'::jsonb,
  'owned_round_idsは持ち主の権限で動く読取専用（STABLE）である'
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
-- PUBLICは、上の関数の実行権限の表がanon・authenticatedへの実効権限として捉えるため、内部ロールとして許容する。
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

-- ============================================================
-- シーケンス権限: シーケンス × ロール × 権限
-- ============================================================
-- publicのシーケンスは、変更の履歴の連番(seq)のものだけである。追記は所有者の権限で動くRPCが行うため、権限を付けない。
-- serial・identityを追加したら、必要な権限だけを付けて期待値表に行を追加する。
-- has_sequence_privilegeはPUBLIC経由を含む実効権限を返す。

create temp table rls_seq_priv_spec (
  seq text, role_name text references rls_role,
  p_usage boolean, p_select boolean, p_update boolean,
  primary key (seq, role_name)
);

insert into rls_seq_priv_spec (seq, role_name, p_usage, p_select, p_update) values
  ('round_events_seq_seq', 'anon', false, false, false),
  ('round_events_seq_seq', 'authenticated', false, false, false),
  ('distance_events_seq_seq', 'anon', false, false, false),
  ('distance_events_seq_seq', 'authenticated', false, false, false),
  ('shot_events_seq_seq', 'anon', false, false, false),
  ('shot_events_seq_seq', 'authenticated', false, false, false),
  ('round_owner_events_seq_seq', 'anon', false, false, false),
  ('round_owner_events_seq_seq', 'authenticated', false, false, false);

create temp table rls_seq_priv_expected as
select s.seq, s.role_name, p.priv, p.allowed
from rls_seq_priv_spec s
cross join lateral (values ('usage', s.p_usage), ('select', s.p_select), ('update', s.p_update)) as p(priv, allowed);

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
-- 新規の表・シーケンス・関数への自動付与: postgresロールの既定権限
-- ============================================================
-- postgresロールがpublicに作る表・シーケンス・関数に、Data APIの役割(anon、authenticated、service_role)への権限が自動で付かない。
-- 関数のPUBLICの実行権限は既定権限で外せないため、上の関数の実行権限の表で確かめる。

select is_empty(
  $$select d.defaclobjtype, g.role_name, a.privilege_type
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    cross join lateral (
      select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as role_name
    ) g
    where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace
      and g.role_name in ('anon', 'authenticated', 'service_role', 'PUBLIC')$$,
  'postgresがpublicに作る表・シーケンス・関数の既定権限（pg_default_acl）にanon・authenticated・service_role・PUBLICが含まれない'
);

select * from finish();

rollback;
