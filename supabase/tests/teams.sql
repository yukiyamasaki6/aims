-- チームの作成、招待コードと加入、チームの管理者の操作、脱退、削除と、利用者の名前の振る舞いを確認する。
-- 認可と拒否の組合せはrpc_matrix.sql、閲覧と権限はrls_matrix.sql、アカウント削除との関係はdelete_account.sqlで固定している。

begin;

select plan(16);

create temp table tm_id (alias text primary key, id uuid not null);
insert into tm_id (alias, id) values
  ('A',  'a7000000-0000-0000-0000-000000000001'),
  ('B',  'a7000000-0000-0000-0000-000000000002'),
  ('C',  'a7000000-0000-0000-0000-000000000003'),
  ('N',  'a7000000-0000-0000-0000-000000000004'),
  ('R',  'a7000000-0000-0000-0000-000000000101'),
  ('D',  'a7000000-0000-0000-0000-000000000201');

grant select, insert on tm_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from tm_id where alias = p_alias $$;

-- 以降の操作の利用者を切り替える。
create function pg_temp.act(p_user text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_user)::text, true) $$;

-- 文を実行し、拒否されたときはSQLSTATE、受け付けたときはokを返す。受け付けた変更は残る。
create function pg_temp.code(p_sql text) returns text
language plpgsql
as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- 呼び出し元がIDを渡してチームを作り、返り値のIDに別名を付ける。
create function pg_temp.mk_team(p_alias text, p_id uuid) returns void
language sql
as $$ insert into tm_id (alias, id) values (p_alias, public.create_team(p_id, p_alias)) $$;

-- チームの所属を 利用者:役割 で利用者の順に表す。
create function pg_temp.members(p_team text) returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias || ':' || m.role, ' ' order by i.alias), '')
  from public.team_members m join tm_id i on i.id = m.user_id
  where m.team_id = pg_temp.id(p_team)
$$;

-- チーム、所属、招待コードの行数。
create function pg_temp.rows(p_team text) returns text
language sql security definer
as $$
  select format('teams=%s members=%s codes=%s',
    (select count(*) from public.teams where id = pg_temp.id(p_team)),
    (select count(*) from public.team_members where team_id = pg_temp.id(p_team)),
    (select count(*) from public.team_invites where team_id = pg_temp.id(p_team)))
$$;

create temp table tm_code (team text primary key, code text not null);
grant select, insert on tm_code to authenticated;

insert into auth.users (id) select id from tm_id where alias in ('A', 'B', 'C', 'N');

-- ============================================================
-- 名前
-- ============================================================

select is(
  (select name from public.users where id = pg_temp.id('N')),
  null,
  '登録した利用者は、名前を決めていない'
);

set local role authenticated;
select pg_temp.act('N');
select is(
  array[
    pg_temp.code($$update public.users set name = 'first' where id = pg_temp.id('N')$$),
    pg_temp.code($$update public.users set name = 'second' where id = pg_temp.id('N')$$)
  ],
  array['ok', 'ok'],
  '本人は名前を決め、決めた後も変えられる'
);
select is(
  array[
    pg_temp.code($$update public.users set name = '' where id = pg_temp.id('N')$$),
    pg_temp.code($$update public.users set name = null where id = pg_temp.id('N')$$),
    (select name from public.users where id = pg_temp.id('N'))
  ],
  array['23514', '23514', 'second'],
  '決めた名前は空にも未定にも戻せず、値が残る'
);

select pg_temp.act('A');
update public.users set name = 'A' where id = pg_temp.id('A');
select pg_temp.act('B');
update public.users set name = 'B' where id = pg_temp.id('B');
select pg_temp.act('C');
update public.users set name = 'C' where id = pg_temp.id('C');

-- ============================================================
-- 作成、招待コード、加入
-- ============================================================

select pg_temp.act('A');
select pg_temp.mk_team('T1', 'a7000000-0000-0000-0000-000000000301');
select pg_temp.mk_team('T2', 'a7000000-0000-0000-0000-000000000302');
select is(
  array[pg_temp.id('T1')::text, pg_temp.members('T1'), pg_temp.rows('T1')],
  array['a7000000-0000-0000-0000-000000000301', 'A:admin', 'teams=1 members=1 codes=0'],
  'チームを作ると、渡したIDが返り、作った人がチームの管理者になり、招待コードは無い'
);

insert into tm_code select 'T1', public.issue_team_invite_code(pg_temp.id('T1'));
insert into tm_code select 'T2', public.issue_team_invite_code(pg_temp.id('T2'));
select is(
  (select count(*) from tm_code c
    join public.team_invites s on s.team_id = pg_temp.id(c.team) and s.code = c.code
    where c.code ~ '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$'),
  2::bigint,
  '発行は、返した招待コード(紛らわしい文字を除く英大文字と数字の12文字)を保存する'
);

select pg_temp.act('B');
select is(
  array[
    public.join_team((select code from tm_code where team = 'T1')),
    public.join_team((select code from tm_code where team = 'T2'))
  ],
  array[pg_temp.id('T1'), pg_temp.id('T2')],
  '招待コードを入力すると、そのチームのIDが返る'
);
select is(
  array[pg_temp.members('T1'), pg_temp.members('T2')],
  array['A:admin B:member', 'A:admin B:member'],
  '加入するとすぐ管理者でないメンバーになり、複数のチームに所属できる'
);

select pg_temp.act('A');
select public.delete_team_invite_code(pg_temp.id('T1'));
select pg_temp.act('C');
select is(
  array[
    pg_temp.code(format('select public.join_team(%L)', (select code from tm_code where team = 'T1'))),
    pg_temp.members('T1')
  ],
  array['PT403', 'A:admin B:member'],
  '削除した招待コードでは加入できず、所属は増えない'
);

-- ============================================================
-- チームの管理者の操作
-- ============================================================

-- T2にCを加え、A(管理者)、B・C(メンバー)にする。
select public.join_team((select code from tm_code where team = 'T2'));

-- 操作を指定の利用者で呼び、呼んだ後の所属を返す。
create function pg_temp.after(p_actor text, p_call text, p_team text) returns text
language plpgsql
as $$
begin
  perform pg_temp.act(p_actor);
  execute p_call;
  return pg_temp.members(p_team);
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.set_role(p_actor text, p_user text, p_role text) returns text
language sql
as $$ select pg_temp.after(p_actor, format('select public.set_team_member_role(%L, %L, %L)', pg_temp.id('T2'), pg_temp.id(p_user), p_role), 'T2') $$;

create function pg_temp.remove(p_actor text, p_user text, p_team text) returns text
language sql
as $$ select pg_temp.after(p_actor, format('select public.remove_team_member(%L, %L)', pg_temp.id(p_team), pg_temp.id(p_user)), p_team) $$;

select is(
  array[
    pg_temp.set_role('A', 'B', 'admin'),
    pg_temp.set_role('B', 'C', 'admin'),
    pg_temp.set_role('B', 'C', 'member'),
    pg_temp.set_role('B', 'C', 'admin'),
    pg_temp.remove('B', 'C', 'T2'),
    pg_temp.set_role('A', 'A', 'member')
  ],
  array[
    'A:admin B:admin C:member',
    'A:admin B:admin C:admin',
    'A:admin B:admin C:member',
    'A:admin B:admin C:admin',
    'A:admin B:admin',
    'A:member B:admin'
  ],
  'チームの管理者は、メンバーを管理者にし、他の管理者をメンバーに戻すか外し、自分もメンバーに戻れる'
);

-- Aは、他にメンバー(B)がいるT1と、自分1人のT3の、唯一の管理者である。
select pg_temp.act('A');
select pg_temp.mk_team('T3', 'a7000000-0000-0000-0000-000000000303');
select is(
  array[
    pg_temp.remove('A', 'A', 'T1'),
    pg_temp.after('A', format('select public.set_team_member_role(%L, %L, ''member'')', pg_temp.id('T1'), pg_temp.id('A')), 'T1'),
    pg_temp.remove('A', 'A', 'T3'),
    pg_temp.after('A', format('select public.set_team_member_role(%L, %L, ''member'')', pg_temp.id('T3'), pg_temp.id('A')), 'T3'),
    pg_temp.members('T1'), pg_temp.members('T3')
  ],
  array['23514', '23514', '23514', '23514', 'A:admin B:member', 'A:admin'],
  'チームの管理者が自分1人のときは、脱退もメンバーに戻ることもできない'
);

-- 文を実行し、拒否されたときはSQLERRM、受け付けたときはokを返す。
create function pg_temp.message(p_sql text) returns text
language plpgsql
as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlerrm;
end;
$$;

select is(
  array[
    pg_temp.message(format('select public.remove_team_member(%L, %L)', pg_temp.id('T3'), pg_temp.id('A'))),
    pg_temp.message(format('select public.set_team_member_role(%L, %L, ''member'')', pg_temp.id('T3'), pg_temp.id('A')))
  ],
  array['team_admin_required', 'team_admin_required'],
  '管理者が自分1人のときの脱退とメンバーに戻る操作の拒否は、管理者が1人以上必要という識別子である'
);

-- errcodeごとの代表。管理者でない利用者の変更(PT403)と、不正な名前(PT422)の文は、英語の識別子である。
select pg_temp.act('B');
select is(
  pg_temp.message(format('select public.rename_team(%L, %L)', pg_temp.id('T1'), 'X')),
  'team_admin_forbidden',
  'チームの管理者でない利用者のチーム名の変更の拒否(PT403)は、team_admin_forbiddenである'
);
select pg_temp.act('A');
select is(
  pg_temp.message(format('select public.rename_team(%L, %L)', pg_temp.id('T1'), '')),
  'team_rename_invalid',
  '空のチーム名への変更の拒否(PT422)は、team_rename_invalidである'
);

-- 権限の値の制約。旧い値ownerは、列の制約が拒否する。関数の持ち主が更新の権限を持つように、ロールを戻して作る。
reset role;
create function pg_temp.raw_role(p_role text) returns text
language plpgsql security definer
as $$
declare
  v_constraint text;
begin
  update public.team_members set role = p_role
  where team_id = pg_temp.id('T1') and user_id = pg_temp.id('B');
  return 'ok';
exception when others then
  get stacked diagnostics v_constraint = constraint_name;
  return sqlstate || ' ' || coalesce(v_constraint, '');
end;
$$;

select is(
  array[pg_temp.raw_role('owner'), pg_temp.members('T1')],
  array['23514 team_members_role_check', 'A:admin B:member'],
  '権限の値にownerを入れると、team_members_role_checkで拒否され、所属は変わらない'
);
set local role authenticated;

-- ============================================================
-- チームの削除
-- ============================================================

-- T1のメンバーBは、距離と矢を持つラウンドの所有者で射手である。
reset role;
insert into public.rounds (id, name, date, format, bow_type)
values (pg_temp.id('R'), 'Member Round', '2026-10-01', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('R'), pg_temp.id('B'));
insert into public.round_shooters (round_id, shooter_number, user_id) values (pg_temp.id('R'), 1, pg_temp.id('B'));
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id('D'), pg_temp.id('R'), 'a', 70, 12, 3, (select id from public.target_faces order by id limit 1));
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values (pg_temp.id('R'), pg_temp.id('D'), 1, 1, 1, '9', 9);
set constraints all immediate;
set constraints all deferred;

create function pg_temp.round_rows() returns text
language sql security definer
as $$
  select concat_ws(' ',
    (select to_jsonb(r)::text from public.rounds r where r.id = pg_temp.id('R')),
    (select string_agg(to_jsonb(u)::text, ',') from public.round_owners u where u.round_id = pg_temp.id('R')),
    (select string_agg(to_jsonb(s)::text, ',') from public.round_shooters s where s.round_id = pg_temp.id('R')),
    (select string_agg(to_jsonb(d)::text, ',') from public.distances d where d.round_id = pg_temp.id('R')),
    (select string_agg(to_jsonb(s)::text, ',') from public.shots s where s.round_id = pg_temp.id('R')))
$$;
create temp table tm_before as select pg_temp.round_rows() as rows;
grant select on tm_before to authenticated;

set local role authenticated;
select pg_temp.act('A');
insert into tm_code (team, code) values ('T1-new', public.issue_team_invite_code(pg_temp.id('T1')));
select public.delete_team(pg_temp.id('T1'));
reset role;
set constraints all immediate;
set constraints all deferred;

select is(
  array[pg_temp.rows('T1'), pg_temp.rows('T2')],
  array['teams=0 members=0 codes=0', 'teams=1 members=2 codes=1'],
  '唯一の管理者がチームを削除すると、そのチームの所属と招待コードが消え、他のチームは残る'
);
select is(pg_temp.round_rows(), (select rows from tm_before), 'チームを削除しても、メンバーのラウンドは変わらない');

select * from finish();

rollback;
