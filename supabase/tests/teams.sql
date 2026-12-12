-- 利用者の名前、チームの作成と招待コードの発行、招待の照会と失効、チームの管理者の操作と、管理者が1人のときの拒否を確認する。
-- 認可と拒否の組合せ、加入と削除の結果はrpc_matrix.sql、閲覧と権限はrls_matrix.sql、アカウント削除との関係はdelete_account.sqlで固定している。

begin;

select plan(22);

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

create temp table tm_code (team text primary key, code text not null);
grant select, insert, update on tm_code to authenticated;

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

insert into tm_code select 'T1', (public.issue_team_invite_code(pg_temp.id('T1'), 604800)).code;
insert into tm_code select 'T2', (public.issue_team_invite_code(pg_temp.id('T2'), 604800)).code;
select is(
  (select count(*) from tm_code c
    join public.team_invites s on s.team_id = pg_temp.id(c.team) and s.code = c.code
    where c.code ~ '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{12}$'),
  2::bigint,
  '発行は、返した招待コード(紛らわしい文字を除く英大文字と数字の12文字)を保存する'
);

-- ============================================================
-- 参加の前の招待の照会
-- ============================================================

-- 照会する利用者Nは、どのチームにも所属しない。
select pg_temp.act('N');
select results_eq(
  $$select name, admin_names, member_count from public.lookup_team_invite((select code from tm_code where team = 'T1'))$$,
  $$values ('T1', array['A'], 1)$$,
  '部外者は、発行した招待コードでチームの名前・管理者の名前・メンバー数の1行を受け取る'
);
select is(
  array[
    (select count(*) from public.teams)::text,
    (select count(*) from public.team_members)::text,
    (select count(*) from public.team_invites)::text,
    pg_temp.members('T1')
  ],
  array['0', '0', '0', 'A:admin'],
  '照会しても所属は増えず、チーム・メンバー・招待コードは読めない'
);

-- 小文字にする比較と、他の種類の招待コードを、乱数に依存しない値にする。
reset role;
update public.team_invites set code = 'ABCDEFGHJKMN' where team_id = pg_temp.id('T2');
update tm_code set code = 'ABCDEFGHJKMN' where team = 'T2';
insert into public.rounds (id, name, date, format, bow_type)
values ('a7000000-0000-0000-0000-000000000020', 'other kind', '2026-12-11', 'outdoor', 'recurve');
insert into public.round_owners (round_id, user_id) values ('a7000000-0000-0000-0000-000000000020', pg_temp.id('A'));
insert into public.round_invites (round_id, code, expires_at) values ('a7000000-0000-0000-0000-000000000020', '0123456789AB', now() + interval '1 day');
set local role authenticated;
select pg_temp.act('N');
select is(
  array[
    pg_temp.code($$select * from public.lookup_team_invite('unregistered')$$),
    pg_temp.code($$select * from public.lookup_team_invite('')$$),
    pg_temp.code($$select * from public.lookup_team_invite('abcdefghjkmn')$$),
    pg_temp.code($$select * from public.lookup_team_invite('0123456789AB')$$)
  ],
  array_fill('PT409 team_invite_code_unmatched'::text, array[4]),
  '照会は、未登録、空文字、小文字にした有効なコード、ラウンドの招待コードを不一致にする'
);

-- 確認の後の無効化。T2へCが参加した後で、Nが照会し、管理者が無効化する。
select pg_temp.act('C');
select public.join_team('ABCDEFGHJKMN');
select pg_temp.act('N');
select results_eq(
  $$select name, admin_names, member_count from public.lookup_team_invite('ABCDEFGHJKMN')$$,
  $$values ('T2', array['A'], 2)$$,
  '無効化の前は照会できる'
);
select pg_temp.act('A');
select public.delete_team_invite_code(pg_temp.id('T2'));
select pg_temp.act('N');
select is(
  array[
    pg_temp.code($$select * from public.lookup_team_invite('ABCDEFGHJKMN')$$),
    pg_temp.code($$select public.join_team('ABCDEFGHJKMN')$$)
  ],
  array_fill('PT409 team_invite_code_unmatched'::text, array[2]),
  '確認の後に無効化したコードは、照会も加入も不一致になる'
);
select is(
  pg_temp.members('T2'),
  'A:admin C:member',
  '無効化したコードでは所属が増えず、参加済みのメンバーは残る'
);

-- 削除したチームの招待コード。以降の操作のためにT2を作り直し、コードを発行する。
select pg_temp.act('A');
update tm_code set code = (select i.code from public.issue_team_invite_code(pg_temp.id('T2'), 604800) i) where team = 'T2';
select pg_temp.mk_team('T3');
insert into tm_code select 'T3', (public.issue_team_invite_code(pg_temp.id('T3'), 604800)).code;
select public.delete_team(pg_temp.id('T3'));
select pg_temp.act('N');
select is(
  pg_temp.code($$select * from public.lookup_team_invite((select code from tm_code where team = 'T3'))$$),
  'PT409 team_invite_code_unmatched',
  '照会は、削除したチームの招待コードを不一致にする'
);

-- 管理者が複数のチーム。T2にCを管理者として加え、照会の後に戻す。
reset role;
update public.team_members set role = 'admin' where team_id = pg_temp.id('T2') and user_id = pg_temp.id('C');
set local role authenticated;
select pg_temp.act('B');
select results_eq(
  $$select name, admin_names, member_count from public.lookup_team_invite((select code from tm_code where team = 'T2'))$$,
  $$values ('T2', array['A', 'C'], 2)$$,
  '管理者が複数なら加わった順(同時刻はIDの順)に並べ、メンバー数は全員を数える'
);
reset role;
update public.team_members set role = 'member' where team_id = pg_temp.id('T2') and user_id = pg_temp.id('C');
set local role authenticated;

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

-- 管理者の操作と脱退の後の照会。Cが外れ、Aがメンバーに戻った後のT2は、管理者がB、メンバー数が2になる。
select pg_temp.act('N');
select results_eq(
  $$select name, admin_names, member_count from public.lookup_team_invite((select code from tm_code where team = 'T2'))$$,
  $$values ('T2', array['B'], 2)$$,
  '照会は、メンバーが外れ管理者が変わった後の、現在の管理者の名前とメンバー数を返す'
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

-- Aは、他にメンバー(B)がいるT1の唯一の管理者である。
select pg_temp.act('A');
select is(
  array[
    pg_temp.message(format('select public.remove_team_member(%L, %L)', pg_temp.id('T1'), pg_temp.id('A'))),
    pg_temp.message(format('select public.set_team_member_role(%L, %L, ''member'')', pg_temp.id('T1'), pg_temp.id('A'))),
    pg_temp.members('T1')
  ],
  array['team_admin_required', 'team_admin_required', 'A:admin B:member'],
  'チームの管理者が自分1人のときは、脱退もメンバーに戻ることもできず、管理者が1人以上必要という識別子で拒否される'
);

-- ============================================================
-- 有効期限
-- ============================================================

create function pg_temp.run(p_actor text, p_sql text) returns text
language plpgsql
as $$
begin
  perform pg_temp.act(p_actor);
  return pg_temp.code(p_sql);
end;
$$;
create function pg_temp.val(p_actor text, p_sql text) returns text
language plpgsql
as $$
declare v text;
begin
  perform pg_temp.act(p_actor);
  execute p_sql into v;
  return v;
end;
$$;

-- 期限の計算。渡した秒数を足した日時になり、nullは無期限(期限なし)で、戻り値は保存したコードである。
reset role;
create temp table x_code (label text primary key, code text, expires_at timestamptz);
grant all on x_code to authenticated;
set local role authenticated;
select pg_temp.act('A');
select pg_temp.mk_team('X0');
insert into x_code select '1h', i.code, i.expires_at from public.issue_team_invite_code(pg_temp.id('X0'), 3600) i;
select is(
  (select (c.code = s.code and c.expires_at = s.expires_at and s.expires_at = now() + interval '1 hour')::text
    from x_code c, public.team_invites s where c.label = '1h' and s.team_id = pg_temp.id('X0')),
  'true',
  '1時間の発行は、保存したコードと、1時間後の期限を返す'
);
select public.delete_team_invite_code(pg_temp.id('X0'));
insert into x_code select '30d', i.code, i.expires_at from public.issue_team_invite_code(pg_temp.id('X0'), 2592000) i;
select is(
  (select (c.code = s.code and c.expires_at = s.expires_at and s.expires_at = now() + interval '30 days')::text
    from x_code c, public.team_invites s where c.label = '30d' and s.team_id = pg_temp.id('X0')),
  'true',
  '30日間の発行は、保存したコードと、30日後の期限を返す'
);
select public.delete_team_invite_code(pg_temp.id('X0'));
insert into x_code select 'unlimited', i.code, i.expires_at from public.issue_team_invite_code(pg_temp.id('X0'), null) i;
select is(
  (select (c.code = s.code and c.expires_at is null and s.expires_at is null)::text
    from x_code c, public.team_invites s where c.label = 'unlimited' and s.team_id = pg_temp.id('X0')),
  'true',
  'nullの発行は、保存したコードと、期限null(無期限)を返す'
);

-- 無期限のコード。管理者だけが読め、照会と加入は有効のまま成功し、発行は23505でコードを変えない。
select is(
  array[
    pg_temp.val('A', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X0'))),
    pg_temp.run('N', format('select * from public.lookup_team_invite(%L)', (select code from x_code where label = 'unlimited'))),
    pg_temp.run('A', format('select public.issue_team_invite_code(%L, 3600)', pg_temp.id('X0'))),
    pg_temp.val('A', format('select (code = %L and expires_at is null)::text from public.team_invites where team_id = %L', (select code from x_code where label = 'unlimited'), pg_temp.id('X0'))),
    pg_temp.run('N', format('select public.join_team(%L)', (select code from x_code where label = 'unlimited'))),
    pg_temp.val('N', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X0'))),
    pg_temp.members('X0')
  ],
  array['1', 'ok', '23505', 'true', 'ok', '0', 'A:admin N:member'],
  '無期限のコードは、管理者だけが読め、照会と加入が成功し、発行は23505で変わらない'
);

-- 期限の境界。チームごとに、期限切れ(過去・ちょうど)と有効(直後)の結果を、読み取り・照会・加入・発行で確認する。

select pg_temp.act('A');
select pg_temp.mk_team('X1');
reset role;
insert into public.team_invites (team_id, code, expires_at) values (pg_temp.id('X1'), 'ABCDEFGHJKM1', now() - interval '1 hour');
set local role authenticated;
select is(
  array[
    pg_temp.val('A', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X1'))),
    pg_temp.run('N', $$select * from public.lookup_team_invite('ABCDEFGHJKM1')$$),
    pg_temp.run('N', $$select public.join_team('ABCDEFGHJKM1')$$),
    pg_temp.members('X1'),
    pg_temp.run('A', format('select public.issue_team_invite_code(%L, 3600)', pg_temp.id('X1'))),
    pg_temp.val('A', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X1'))),
    pg_temp.val('A', 'select (expires_at = now() + interval ''1 hour'')::text from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X1')))
  ],
  array['0', 'PT409 team_invite_code_unmatched', 'PT409 team_invite_code_unmatched', 'A:admin', 'ok', '1', 'true'],
  '期限が過去のコードは、管理者にも読めず、照会と加入は区別のない不一致で所属を増やさず、発行は古い行を消して新しい期限の1行にする'
);

select pg_temp.act('A');
select pg_temp.mk_team('X2');
reset role;
insert into public.team_invites (team_id, code, expires_at) values (pg_temp.id('X2'), 'ABCDEFGHJKM2', now());
set local role authenticated;
select is(
  array[
    pg_temp.val('A', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X2'))),
    pg_temp.run('N', $$select * from public.lookup_team_invite('ABCDEFGHJKM2')$$),
    pg_temp.run('N', $$select public.join_team('ABCDEFGHJKM2')$$),
    pg_temp.members('X2'),
    pg_temp.run('A', format('select public.issue_team_invite_code(%L, 3600)', pg_temp.id('X2'))),
    pg_temp.val('A', 'select count(*) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X2'))),
    pg_temp.val('A', 'select (expires_at = now() + interval ''1 hour'')::text from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X2')))
  ],
  array['0', 'PT409 team_invite_code_unmatched', 'PT409 team_invite_code_unmatched', 'A:admin', 'ok', '1', 'true'],
  '期限がちょうどのコードは、管理者にも読めず、照会と加入は区別のない不一致で所属を増やさず、発行は古い行を消して新しい期限の1行にする'
);

select pg_temp.act('A');
select pg_temp.mk_team('X3');
reset role;
insert into public.team_invites (team_id, code, expires_at) values (pg_temp.id('X3'), 'ABCDEFGHJKM3', now() + interval '1 microsecond');
set local role authenticated;
select is(
  array[
    pg_temp.val('A', 'select concat_ws('','', code, (expires_at = now() + interval ''1 microsecond'')::text) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X3'))),
    pg_temp.run('N', $$select * from public.lookup_team_invite('ABCDEFGHJKM3')$$),
    pg_temp.run('A', format('select public.issue_team_invite_code(%L, 3600)', pg_temp.id('X3'))),
    pg_temp.val('A', 'select concat_ws('','', code, (expires_at = now() + interval ''1 microsecond'')::text) from public.team_invites where team_id = ' || quote_literal(pg_temp.id('X3'))),
    pg_temp.run('N', $$select public.join_team('ABCDEFGHJKM3')$$),
    pg_temp.members('X3')
  ],
  array['ABCDEFGHJKM3,true', 'ok', '23505', 'ABCDEFGHJKM3,true', 'ok', 'A:admin N:member'],
  '期限が直後(1マイクロ秒後)のコードは、読め、照会と加入ができ、発行は23505で既存のコードと期限を変えない'
);

select * from finish();

rollback;
