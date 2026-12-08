begin;

select plan(45);

select ok(
  exists (select 1 from auth.users where id = '00000000-0000-4000-8000-000000000001'
    and banned_until = '9999-01-01 00:00:00+00' and email is null and encrypted_password is null)
    and exists (select 1 from public.users where id = '00000000-0000-4000-8000-000000000001'),
  '匿名化先は認証とプロフィールに存在し、無期限停止・メールなし・パスワードなしである'
);

select ok(
  exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'preset_rounds' and column_name = 'owner_id')
    and exists (select 1 from pg_constraint
      where conrelid = 'public.preset_rounds'::regclass and conname = 'preset_rounds_owner_id_fkey' and contype = 'f'),
  'preset_roundsのowner_idと外部キーを持つ'
);

select ok(
  exists (select 1 from pg_constraint
    where conrelid = 'public.round_owners'::regclass and conname = 'round_owners_round_id_fkey'
      and contype = 'f' and not condeferrable),
  'round_ownersのラウンド外部キーは遅延不可である'
);

select is(
  (select count(*) from pg_constraint where conrelid in ('public.distances'::regclass, 'public.preset_distances'::regclass)
    and conname in ('distances_distance_max', 'distances_total_ends_max', 'distances_arrows_per_end_max',
      'preset_distances_distance_max', 'preset_distances_total_ends_max', 'preset_distances_arrows_per_end_max')
    and contype = 'c' and convalidated),
  6::bigint,
  '距離とプリセット距離の上限CHECKは6件とも有効である'
);

select is(
  (select count(*) from pg_class where oid in ('public.distances_round_id_idx'::regclass, 'public.round_owners_user_id_idx'::regclass)
    and relkind = 'i'),
  2::bigint,
  '履歴用の2索引が存在する'
);

select is(
  (select count(*) from pg_policies where schemaname = 'public' and tablename in ('distances', 'shots')
    and policyname = 'select_if_readable' and cmd = 'SELECT'),
  2::bigint,
  'distancesとshotsのSELECTポリシーは各1件である'
);

select ok(
  to_regprocedure('public.history_rounds(text,text,date,date,jsonb,uuid[])') is not null,
  'history_roundsは所有者の指定の引数を持つ'
);

select is(
  (select jsonb_build_array(p.prosecdef, p.proowner::regrole::text,
     exists (select 1 from unnest(p.proconfig) as c(v) where c.v like 'search\_path=%'))
   from pg_proc p where p.oid = to_regprocedure('public.owned_round_ids()')),
  '[true, "postgres", true]'::jsonb,
  'owned_round_idsは、持ち主がpostgresでsearch_pathを固定したSECURITY DEFINERの関数として存在する'
);

select ok(
  (select count(*) from public.target_faces) > 0
    and (select count(*) from public.target_face_spots) > 0
    and (select count(*) from public.target_face_rings) > 0
    and (select count(*) from public.preset_rounds where owner_id is null) > 0
    and (select count(*) from public.preset_distances) > 0,
  '公式の的3表と公式プリセット2表は投入されている'
);

-- 的の配置
select ok(
  exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'target_faces' and column_name = 'placement'
      and data_type = 'text' and is_nullable = 'NO' and column_default is null),
  'target_faces.placementはtextでNOT NULLで、既定値がない'
);

select ok(
  exists (select 1 from pg_constraint
    where conrelid = 'public.target_faces'::regclass and conname = 'target_faces_placement_check'
      and contype = 'c' and convalidated),
  'target_faces.placementの値を限るCHECK制約が有効である'
);

-- 矢のマス目形式
select is(
  (select array_agg(a.attname::text order by k.ord)
    from pg_constraint c
    cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
    where c.conrelid = 'public.shots'::regclass and c.contype = 'p'),
  array['distance_id', 'end_number', 'shot_number'],
  'shotsの主キーはマス(distance_id, end_number, shot_number)である'
);

select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public' and is_nullable = 'NO'
      and ((table_name = 'shots' and column_name in ('end_number', 'shot_number'))
        or (table_name = 'shot_events' and column_name in ('distance_id', 'end_number', 'shot_number')))),
  5::bigint,
  'shotsとshot_eventsのマスの列はNOT NULLである'
);

select ok(
  to_regprocedure('public.ensure_email_identity()') is not null
    and to_regprocedure('public.keep_email_identity()') is not null,
  'メールの手段を作る関数と、削除を拒否するトリガー関数が存在する'
);

select is(
  (select count(*) from pg_trigger where tgrelid = 'auth.identities'::regclass
    and tgname = 'keep_email_identity' and not tgisinternal and tgenabled = 'O'),
  1::bigint,
  'メールの手段の削除を拒否するトリガーがauth.identitiesに1件、有効で存在する'
);

-- 射手の番号参照
select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name in ('shots', 'shot_events') and column_name = 'shooter_id'),
  0::bigint,
  'shotsとshot_eventsはshooter_idの列を持たない'
);

-- 所有者の表
select is(
  (select string_agg(column_name || ':' || is_nullable, ' ' order by column_name) from information_schema.columns
    where table_schema = 'public' and table_name = 'round_owners'),
  'created_at:NO round_id:NO shooter_number:YES updated_at:NO user_id:NO',
  'round_ownersはidと役割の列を持たず、射手の番号はNULLを持て、利用者はNOT NULLである'
);

-- 主キーと一意の制約を 表:種類:列 で表す。
create function pg_temp.keys(p_tables regclass[]) returns text
language sql stable
as $$
  select string_agg(
    c.conrelid::regclass::text || ':' || c.contype::text || ':'
      || (select string_agg(a.attname::text, ',' order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum),
    ' ' order by array_position(p_tables, c.conrelid::regclass), c.contype, c.conname)
  from pg_constraint c
  where c.contype in ('p', 'u') and c.conrelid = any (p_tables)
$$;

-- 表が持つ外部キーを 表:列->参照先:削除時の動作 で表す。削除でNULLにする列を限る外部キーは、その列を足す。
create function pg_temp.own_fks(p_tables regclass[]) returns text
language sql stable
as $$
  select string_agg(
    c.conrelid::regclass::text || ':'
      || (select string_agg(a.attname::text, ',' order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
      || '->' || c.confrelid::regclass::text || ':' || c.confdeltype::text
      || coalesce('(' || (select string_agg(a.attname::text, ',')
            from unnest(c.confdelsetcols) as k(attnum)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) || ')', ''),
    ' ' order by array_position(p_tables, c.conrelid::regclass), c.conname)
  from pg_constraint c
  where c.contype = 'f' and c.conrelid = any (p_tables)
$$;

select is(
  pg_temp.keys(array['public.round_owners']::regclass[]),
  'round_owners:p:round_id,user_id round_owners:u:round_id,shooter_number',
  '所有者の行はラウンドと利用者が主キーで、射手の番号はラウンドの中で一意である'
);

select is(
  pg_temp.own_fks(array['public.round_owners']::regclass[]),
  'round_owners:round_id->rounds:c round_owners:user_id->users:a',
  '所有者の行はラウンドの削除に連鎖し、利用者の削除には連鎖しない'
);

select throws_ok(
  $$insert into public.round_owners (round_id, user_id) values (gen_random_uuid(), '00000000-0000-4000-8000-000000000001')$$,
  '23514',
  null,
  '削除済みの利用者は所有者にできない'
);

create function pg_temp.try_round_event(p_type text) returns text
language plpgsql
as $$
begin
  insert into public.round_events (event_id, round_id, type, author_id)
  values (gen_random_uuid(), 'f0000000-0000-4000-8000-000000000001', p_type, '00000000-0000-4000-8000-000000000001');
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- 所有者の変更履歴
select is(
  pg_temp.keys(array['public.round_owner_events']::regclass[]),
  'round_owner_events:p:event_id',
  '所有者の変更履歴は記録ごとのIDが主キーである'
);

select is(
  (select string_agg(a.attname::text, ',')
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indexrelid = to_regclass('public.round_owner_events_round_id_idx') and i.indisvalid and i.indnatts = 1),
  'round_id',
  'round_owner_events(round_id)の索引を持つ'
);

-- 外部キーの名前に依らないよう、列の順に並べる。
select is(
  (select string_agg(f, ' ' order by f)
    from unnest(string_to_array(pg_temp.own_fks(array['public.round_owner_events']::regclass[]), ' ')) as f),
  'round_owner_events:author_id->users:a round_owner_events:round_id->rounds:a round_owner_events:user_id->users:a',
  '所有者の変更履歴はラウンドと利用者を参照し、どれも削除に連鎖しない'
);

select is(
  (select column_default || ' ' || is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'round_owner_events' and column_name = 'created_at'),
  'clock_timestamp() NO',
  'round_owner_events.created_atの既定値はclock_timestamp()で、NOT NULLである'
);

select is(
  (select pronargdefaults::int from pg_proc
    where oid = to_regprocedure('public.set_round_owner_number(uuid,uuid,integer)')),
  0,
  'set_round_owner_numberの引数は既定値を持たない(省略で番号が外れない)'
);

select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'round_events' and column_name in ('shooter_number', 'shooter_user_id', 'user_id')),
  0::bigint,
  'round_eventsは射手の列を持たない'
);

-- 同じ列の行を、削除の種類では保存でき、割り当ての種類では保存できないことを比べる。
insert into public.rounds (id, name, date, format, bow_type)
values ('f0000000-0000-4000-8000-000000000001', 'Final State', '2026-10-01', 'outdoor', 'recurve');
select results_eq(
  $$with attempts as (
      select pg_temp.try_round_event(t.type) as result, t.type
      from (values ('DISABLED'), ('SHOOTER_ASSIGNED'), ('SHOOTER_UNASSIGNED')) as t(type)
    )
    select type || '=' || result from attempts order by type$$,
  $$values ('DISABLED=ok'), ('SHOOTER_ASSIGNED=23514'), ('SHOOTER_UNASSIGNED=23514')$$,
  'round_eventsは射手の割り当てと外すの種類を持たない'
);

create function pg_temp.try_owner_event(p_type text) returns text
language plpgsql
as $$
begin
  insert into public.round_owner_events (round_id, user_id, author_id, type)
  values ('f0000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', p_type);
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

select is(
  (select string_agg(t.type || '=' || pg_temp.try_owner_event(t.type), ' ' order by t.ord)
    from unnest(array['ADDED', 'NUMBER_CHANGED', 'LEFT', 'ACCOUNT_DELETED', 'ADD_CANCELLED', 'CREATED', 'UPDATED'])
      with ordinality as t(type, ord)),
  'ADDED=ok NUMBER_CHANGED=ok LEFT=ok ACCOUNT_DELETED=ok ADD_CANCELLED=ok CREATED=23514 UPDATED=23514',
  '所有者の変更履歴の種類は、追加、番号の変更、離脱、アカウント削除、追加の取り消しだけである'
);

select is(
  (select concat_ws(' ', data_type, is_nullable, is_identity, identity_generation) from information_schema.columns
    where table_schema = 'public' and table_name = 'round_owner_events' and column_name = 'seq'),
  'bigint NO YES ALWAYS',
  'round_owner_events.seqはNOT NULLのbigintで、常にDBが採番するidentityである'
);

with added as (
  insert into public.round_owner_events (event_id, round_id, user_id, author_id, type)
  values ('f0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'ADDED')
  returning event_id, seq
)
select is(
  (select string_agg(event_id || ':' || (seq is not null), ',') from added),
  'f0000000-0000-4000-8000-000000000002:true',
  'seqを省略した所有者の変更履歴の追記は、seqが振られる'
);

select throws_ok(
  $$insert into public.round_owner_events (event_id, round_id, user_id, author_id, type, seq)
    values ('f0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'ADDED', 1)$$,
  '428C9',
  null,
  'seqの値を指定した所有者の変更履歴の追記は拒否される'
);

select is(
  (select count(*) from public.round_owner_events where event_id = 'f0000000-0000-4000-8000-000000000003'),
  0::bigint,
  '拒否された所有者の変更履歴は残らない'
);

-- チームの表
select is(
  (select column_default || ' ' || is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'team_members' and column_name = 'role'),
  '''member''::text NO',
  'team_members.roleの既定値はmemberで、NOT NULLである'
);

select throws_ok(
  $$insert into public.team_members (team_id, user_id, role) values (gen_random_uuid(), gen_random_uuid(), 'representative')$$,
  '23514',
  null,
  'team_members.roleは、adminとmember以外の値を持てない'
);

select throws_ok(
  $$insert into public.team_members (team_id, user_id, role) values (gen_random_uuid(), gen_random_uuid(), 'owner')$$,
  '23514',
  null,
  'team_members.roleに旧い値ownerを入れると、制約が拒否する'
);

select is(
  (select array_agg(v order by v) from (
    select unnest(array['admin', 'member', 'owner']) as v) x
    where pg_get_constraintdef(
      (select oid from pg_constraint
        where conrelid = 'public.team_members'::regclass and conname = 'team_members_role_check')
    ) like '%''' || v || '''%'),
  array['admin', 'member'],
  'team_members_role_checkは、adminとmemberだけを許す'
);

-- 管理者の関数とトリガーと方針は新しい名前で、旧い名前は残らない。
select is(
  array[
    to_regprocedure('public.is_team_owner(uuid)') is null,
    to_regprocedure('public.require_team_owner()') is null,
    not exists (select 1 from pg_trigger where tgname = 'require_team_owner' and not tgisinternal),
    not exists (select 1 from pg_policy where polname = 'select_if_owner'),
    to_regprocedure('public.is_team_admin(uuid)') is not null,
    to_regprocedure('public.require_team_admin()') is not null,
    exists (select 1 from pg_trigger where tgname = 'require_team_admin' and not tgisinternal
      and tgrelid = 'public.team_members'::regclass),
    exists (select 1 from pg_policy where polname = 'select_if_admin'
      and polrelid = 'public.team_invites'::regclass)
  ],
  array[true, true, true, true, true, true, true, true],
  '旧いis_team_owner・require_team_owner・select_if_ownerは無く、is_team_admin・require_team_admin(関数とトリガー)・select_if_adminがある'
);

-- 旧い名前と値への参照は、PL/pgSQLの本文からは依存に記録されないため、本文の検索で確かめる。ラウンドの所有者の関数は対象にしない。
select is(
  array[
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc like '%is_team_owner%'),
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc like '%team_members%' and p.prosrc like '%''owner''%')
  ],
  array[0::bigint, 0::bigint],
  'publicの関数の本文に、is_team_ownerと、team_membersを書く本文の中のownerが残らない'
);

-- チームの書き込みの関数は、定義者の権限、固定のsearch_path、持ち主postgresを持つ。
select is(
  (select string_agg(p.proname || ':' || p.prosecdef || ':' || coalesce(p.proconfig @> array['search_path=""'], false) || ':' || r.rolname || ':' || p.provolatile::text,
      ' ' order by p.proname)
    from pg_proc p
    join pg_roles r on r.oid = p.proowner
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('create_team', 'rename_team', 'delete_team', 'issue_team_invite_code',
        'delete_team_invite_code', 'remove_team_member', 'set_team_member_role', 'is_team_admin')),
  'create_team:true:true:postgres:v delete_team:true:true:postgres:v delete_team_invite_code:true:true:postgres:v is_team_admin:true:true:postgres:s issue_team_invite_code:true:true:postgres:v remove_team_member:true:true:postgres:v rename_team:true:true:postgres:v set_team_member_role:true:true:postgres:v',
  'チームの書き込みの関数と is_team_admin は、定義者の権限、固定のsearch_path、持ち主postgresを持ち、is_team_adminだけSTABLEである'
);

select is(
  pg_temp.keys(array['public.teams', 'public.team_members', 'public.team_invites']::regclass[]),
  'teams:p:id team_members:p:team_id,user_id team_invites:p:team_id team_invites:u:code',
  'チーム、所属、招待コードの主キーと一意が期待どおりで、招待コードはチームごとに1行である'
);

select is(
  pg_temp.own_fks(array['public.team_members', 'public.team_invites']::regclass[]),
  'team_members:team_id->teams:c team_members:user_id->users:a team_invites:team_id->teams:c',
  '所属と招待コードはチームの削除に連鎖し、所属は利用者の削除に連鎖しない'
);

select is(
  (select string_agg(a.attname::text, ',')
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indexrelid = to_regclass('public.team_members_user_id_idx') and i.indisvalid and i.indnatts = 1),
  'user_id',
  'team_members(user_id)の索引を持つ'
);

-- 外部キーを 表:列->参照先の列:削除時の動作+更新時の動作 で表す。
create function pg_temp.fks(p_parent regclass) returns text
language sql stable
as $$
  select string_agg(
    c.conrelid::regclass::text || ':'
      || (select string_agg(a.attname::text, ',' order by k.ord)
            from unnest(c.conkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
      || '->'
      || (select string_agg(a.attname::text, ',' order by k.ord)
            from unnest(c.confkey) with ordinality as k(attnum, ord)
            join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
      || ':' || c.confdeltype::text || c.confupdtype::text,
    ' ' order by c.conrelid::regclass::text, c.conname)
  from pg_constraint c
  where c.contype = 'f' and c.confrelid = p_parent
    and c.conrelid in ('public.shots'::regclass, 'public.shot_events'::regclass)
$$;

select is(
  pg_temp.fks('public.distances'),
  'shot_events:round_id,distance_id->round_id,id:aa shots:round_id,distance_id->round_id,id:ca',
  'shotsとshot_eventsの距離の外部キーは(round_id, distance_id)の1本だけで、矢だけが削除に連鎖する'
);

select is(
  (select count(*) from pg_index i
    where i.indrelid in ('public.shots'::regclass, 'public.shot_events'::regclass)
      and i.indisvalid
      and (select string_agg(a.attname::text, ',' order by k.ord)
             from unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
             join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum) = 'round_id,shooter_number'),
  2::bigint,
  'shotsとshot_eventsは(round_id, shooter_number)の索引を持つ'
);

select is(
  (select string_agg(confdeltype::text, ',') from pg_constraint
    where conrelid = 'public.round_owners'::regclass and contype = 'f' and confrelid = 'public.users'::regclass),
  'a',
  'round_owners.user_idの外部キーは利用者の削除に連鎖しない'
);

select * from finish();

rollback;
