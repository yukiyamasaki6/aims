-- 利用者の名前、チームの作成と招待コードの発行、チームの管理者の操作と、管理者が1人のときの拒否を確認する。
-- 認可と拒否の組合せ、加入と削除の結果はrpc_matrix.sql、閲覧と権限はrls_matrix.sql、アカウント削除との関係はdelete_account.sqlで固定している。

begin;

select plan(9);

create temp table tm_id (alias text primary key, id uuid not null);
insert into tm_id (alias, id) values
  ('A',  'a7000000-0000-0000-0000-000000000001'),
  ('B',  'a7000000-0000-0000-0000-000000000002'),
  ('C',  'a7000000-0000-0000-0000-000000000003'),
  ('N',  'a7000000-0000-0000-0000-000000000004');

grant select, insert on tm_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from tm_id where alias = p_alias $$;

-- 以降の操作の利用者を切り替える。
create function pg_temp.act(p_user text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_user)::text, true) $$;

-- 文を実行し、拒否されたときはSQLSTATEと関数・トリガーが定める文言(PostgreSQLが作る文言は除く)、受け付けたときはokを返す。受け付けた変更は残る。
create function pg_temp.code(p_sql text) returns text
language plpgsql
as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate || case when sqlerrm ~ '^[a-z0-9_]+$' then ' ' || sqlerrm else '' end;
end;
$$;

-- チームを作り、返り値のIDに別名を付ける。
create function pg_temp.mk_team(p_alias text) returns void
language sql
as $$ insert into tm_id (alias, id) values (p_alias, public.create_team(p_alias)) $$;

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
  array['23514', '23514 user_name_required', 'second'],
  '決めた名前は空にも未定にも戻せず、値が残る'
);

select pg_temp.act('A');
update public.users set name = 'A' where id = pg_temp.id('A');
select pg_temp.act('B');
update public.users set name = 'B' where id = pg_temp.id('B');
select pg_temp.act('C');
update public.users set name = 'C' where id = pg_temp.id('C');

-- ============================================================
-- 作成、招待コード
-- ============================================================

select pg_temp.act('A');
select pg_temp.mk_team('T1');
select pg_temp.mk_team('T2');
select is(
  array[(select name from public.teams where id = pg_temp.id('T1')), pg_temp.members('T1'), pg_temp.rows('T1')],
  array['T1', 'A:admin', 'teams=1 members=1 codes=0'],
  'チームを作ると、作ったチームのIDが返り、作った人がチームの管理者になり、招待コードは無い'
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

-- ============================================================
-- チームの管理者の操作
-- ============================================================

-- T1にBを、T2にBとCを加え、T1をA(管理者)・B(メンバー)、T2をA(管理者)・B・C(メンバー)にする。
select pg_temp.act('B');
select public.join_team((select code from tm_code where team = 'T1'));
select public.join_team((select code from tm_code where team = 'T2'));
select pg_temp.act('C');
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
select pg_temp.mk_team('T3');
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

-- 管理者でない利用者の変更の拒否(PT403)の文は、英語の識別子である。
select pg_temp.act('B');
select is(
  pg_temp.message(format('select public.rename_team(%L, %L)', pg_temp.id('T1'), 'X')),
  'rename_team_forbidden',
  'チームの管理者でない利用者のチーム名の変更の拒否(PT403)は、rename_team_forbiddenである'
);

select * from finish();

rollback;
