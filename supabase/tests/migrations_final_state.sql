-- migrationを当てた後のDBの構造のうち、機能のテストが確かめていないものを確認する。
-- 対象は、挙動に現れない索引、RPCが先に拒否するため表で確かめられない制約、外部キーの削除時の動作などである。
-- 機能のテストが挙動で確かめている構造と、PostgreSQL自身の振る舞いは、ここに置かない。

begin;

select plan(25);

select is(
  (select count(*) from pg_class where oid in ('public.distances_round_id_idx'::regclass, 'public.round_owners_user_id_idx'::regclass)
    and relkind = 'i'),
  2::bigint,
  '履歴用の2索引が存在する'
);

-- 矢のマス目形式
select is(
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'shot_events' and is_nullable = 'NO'
      and column_name in ('distance_id', 'end_number', 'shot_number')),
  3::bigint,
  'shot_eventsのマスの列はNOT NULLである'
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

-- 所有者の表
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

insert into public.rounds (id, name, date, format, bow_type)
values ('f0000000-0000-4000-8000-000000000001', 'Final State', '2026-10-01', 'outdoor', 'recurve');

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

-- 4種類の記録はRPCのテストが作る。ここでは、それ以外の種類を表が拒否することを確かめる。
select is(
  (select string_agg(t.type || '=' || pg_temp.try_owner_event(t.type), ' ' order by t.ord)
    from unnest(array['ADDED', 'NUMBER_CHANGED', 'LEFT', 'ACCOUNT_DELETED', 'CREATED', 'UPDATED'])
      with ordinality as t(type, ord)),
  'ADDED=ok NUMBER_CHANGED=ok LEFT=ok ACCOUNT_DELETED=ok CREATED=23514 UPDATED=23514',
  '所有者の変更履歴の種類は、追加、番号の変更、離脱、アカウント削除だけである'
);

select is(
  (select concat_ws(' ', data_type, is_nullable, is_identity, identity_generation) from information_schema.columns
    where table_schema = 'public' and table_name = 'round_owner_events' and column_name = 'seq'),
  'bigint NO YES ALWAYS',
  'round_owner_events.seqはNOT NULLのbigintで、常にDBが採番するidentityである'
);

-- チームの表
select is(
  pg_temp.keys(array['public.team_invites']::regclass[]),
  'team_invites:p:team_id team_invites:u:code',
  '招待コードはチームごとに1行で、コードは全体で一意である'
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
  'shotsとshot_eventsは距離を(round_id, distance_id)で参照し、矢だけが距離の削除に連鎖する'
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


select is(pg_temp.keys(array['public.round_invites']::regclass[]),
 'round_invites:p:round_id round_invites:u:code', 'コードはラウンドごと1件で全ラウンドで一意');
select is(pg_temp.own_fks(array['public.round_invites']::regclass[]),
 'round_invites:round_id->rounds:c', 'コードはラウンドを参照し物理削除に連鎖する');
select results_eq(
 $$select column_name::text collate "default", data_type::text collate "default", is_nullable::text collate "default" from information_schema.columns where table_schema='public' and table_name='round_invites' order by ordinal_position$$,
 $$values ('round_id','uuid','NO'),('code','text','NO'),('expires_at','timestamp with time zone','NO'),('created_at','timestamp with time zone','NO'),('updated_at','timestamp with time zone','NO')$$,
 'コード表は5列の型とNOT NULLを持つ(期限は必須)');
select is((select column_default from information_schema.columns where table_schema='public' and table_name='round_invites' and column_name='expires_at'), null, 'ラウンドのコードの期限は既定値を持たない');
select is((select column_default from information_schema.columns where table_schema='public' and table_name='team_invites' and column_name='expires_at'), null, 'チームのコードの期限は既定値を持たない');
select is((select count(*) from information_schema.columns where table_schema='public' and table_name='round_invites' and column_name in ('created_at','updated_at') and column_default='now()'),2::bigint,'コードの両時刻はnow()を既定値にする');
select is(
  array[
    pg_get_function_result('public.issue_round_invite_code(uuid,integer)'::regprocedure),
    pg_get_function_result('public.issue_team_invite_code(uuid,integer)'::regprocedure)
  ],
  array_fill('TABLE(code text, expires_at timestamp with time zone)'::text, array[2]),
  '発行は、発行したコードと期限を返す'
);
select results_eq(
 $$select column_name::text collate "default", is_nullable::text collate "default" from information_schema.columns where table_schema='public' and table_name='team_invites' and column_name = 'expires_at'$$,
 $$values ('expires_at','YES')$$,
 'チームのコードの期限はNULL(無期限)を許す');
select is((select count(*) from pg_constraint where conrelid = 'public.round_invites'::regclass and contype = 'c'), 0::bigint, 'ラウンドのコード表はcodeの形式の検査を持たない');

-- 招待コードだけで呼べる照会は、返す列を増やすと参加の前に見せる情報が増える。
select is(
  array[
    pg_get_function_result('public.lookup_team_invite(text)'::regprocedure),
    pg_get_function_result('public.lookup_round_invite(text)'::regprocedure)
  ],
  array['TABLE(name text, admin_names text[], member_count integer)', 'TABLE(name text, date date, owner_names text[])'],
  '招待の照会は、チームの名前・管理者名・メンバー数、ラウンドの名前・日付・所有者名だけを返す'
);

select * from finish();

rollback;
