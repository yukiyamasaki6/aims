-- 所有者の不変条件と、コード参加後の所有権を確認する。
--   - 残るラウンドには所有者が1人以上いる。検査はコミットの時点で働くため、SET CONSTRAINTS ALL IMMEDIATEで発火させる
--   - 加えられた利用者は、チームを脱退しても所有者のままである
-- 操作の可否と拒否はrpc_matrix.sql、削除の再送と削除済みの結果はrounds.sqlで固定している。

begin;

select plan(7);

create temp table rr_id (alias text primary key, id uuid not null);
insert into rr_id (alias, id) values
  ('A',  'a6000000-0000-0000-0000-000000000001'),
  ('B',  'a6000000-0000-0000-0000-000000000002'),
  ('E',  'a6000000-0000-0000-0000-000000000003'),
  ('T',  'a6000000-0000-0000-0000-000000000004'),
  ('RN', 'a6000000-0000-0000-0000-000000000101'),
  ('RA', 'a6000000-0000-0000-0000-000000000102'),
  ('RS', 'a6000000-0000-0000-0000-000000000103'),
  ('RP', 'a6000000-0000-0000-0000-000000000104'),
  ('R0', 'a6000000-0000-0000-0000-000000000105'),
  ('R1', 'a6000000-0000-0000-0000-000000000106'),
  ('RL', 'a6000000-0000-0000-0000-000000000107'),
  ('D',  'a6000000-0000-0000-0000-000000000201'),
  ('T1', 'a6000000-0000-0000-0000-000000000301');

grant select on rr_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from rr_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('a6000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

-- 文を順に実行してから、コミットの時点の検査を発火させる。拒否されたときはSQLSTATEと関数・トリガーが定める文言(PostgreSQLが作る文言は除く)を返して全て取り消し、通ったときはokを返す。
create function pg_temp.commit_check(variadic p_statements text[]) returns text
language plpgsql
as $$
declare
  v_statement text;
begin
  foreach v_statement in array p_statements loop
    execute v_statement;
  end loop;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  return sqlstate || case when sqlerrm ~ '^[a-z0-9_]+$' then ' ' || sqlerrm else '' end;
end;
$$;

-- ラウンドの所有者を 利用者:番号 で別名の順に表す。番号が無ければ-。
create function pg_temp.owners(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias || ':' || coalesce(u.shooter_number::text, '-'), ',' order by i.alias), '')
  from public.round_owners u join rr_id i on i.id = u.user_id
  where u.round_id = pg_temp.id(p_round)
$$;

create function pg_temp.insert_round(p_round text) returns text
language sql stable
as $$
  select format(
    'insert into public.rounds (id, name, date, format, bow_type) values (%L, %L, ''2026-10-01'', ''outdoor'', ''recurve'')',
    pg_temp.id(p_round), p_round
  )
$$;

create function pg_temp.act(p_user text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_user)::text, true) $$;

insert into auth.users (id) select id from rr_id where alias in ('A', 'B', 'E', 'T');

-- A、B、Tは同じチームのメンバーである。Eはどのチームにも所属しない。
update public.users set name = 'member' where id in (select id from rr_id where alias in ('A', 'B', 'T'));
insert into public.teams (id, name) values (pg_temp.id('T1'), 'Roles Team');
insert into public.team_members (team_id, user_id, role)
select pg_temp.id('T1'), pg_temp.id(v.usr), v.role
from (values ('A', 'admin'), ('B', 'member'), ('T', 'member')) as v (usr, role);

-- RA: 所有者を加える確認用(所有者A、距離D)。RS: 所有者の交代用(Aは番号を持たない)。RP: 物理削除用。RL: 最後の所有者の脱退用。
insert into public.rounds (id, name, date, format, bow_type)
select pg_temp.id(alias), alias, '2026-10-01', 'outdoor', 'recurve'
from rr_id where alias in ('RA', 'RS', 'RP', 'RL');
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values ('RA', 'A', 1), ('RS', 'A', null), ('RP', 'A', 1), ('RL', 'A', 1)) as v (round, usr, n);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
select pg_temp.id(v.distance), pg_temp.id(v.round), 'a', 70, 12, 3, (select id from public.target_faces order by id limit 1)
from (values ('D', 'RA')) as v (distance, round);
set constraints all immediate;
set constraints all deferred;

-- ============================================================
-- 作成と所有者を加える
-- ============================================================

set local role authenticated;
select pg_temp.act('A');

select is(
  pg_temp.commit_check(format('select public.create_round(%L, %L, ''New'', ''2026-10-01'', ''outdoor'', ''recurve'', ''[]'')', pg_temp.ev(1), pg_temp.id('RN'))),
  'ok',
  'create_roundで作ったラウンドは、所有者の検査を通る'
);

-- AがRAへ同じチームのメンバーTを加え、Tがチームを脱退する。
reset role;
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id('RA'), '0123456789AB', now() + interval '1 day');
set local role authenticated;
select pg_temp.act('T');
select public.join_round('0123456789AB');
select public.remove_team_member(pg_temp.id('T1'), pg_temp.id('T'));
select is(
  array[
    public.record_shots(jsonb_build_array(jsonb_build_object(
      'shot_event_id', pg_temp.ev(2), 'distance_id', pg_temp.id('D'), 'end_number', 1, 'shot_number', 1,
      'score_str', '9', 'score_int', 9, 'shooter_number', 2
    ))) -> 0 ->> 'applied',
    pg_temp.owners('RA')
  ],
  array['true', 'A:1,T:-'],
  '加えられた人は、チームを脱退しても所有者のまま記録できる'
);

-- ============================================================
-- 所有者の不変条件
-- ============================================================

reset role;

select is(
  pg_temp.commit_check(
    format('delete from public.round_owners where round_id = %L and user_id = %L', pg_temp.id('RS'), pg_temp.id('A')),
    format('insert into public.round_owners (round_id, user_id) values (%L, %L)', pg_temp.id('RS'), pg_temp.id('B'))
  ),
  'ok',
  '同じトランザクションの途中で所有者がいなくても、確定の時点でいれば通る'
);

select is(
  pg_temp.commit_check(
    format('delete from public.round_events where round_id = %L', pg_temp.id('RP')),
    format('delete from public.rounds where id = %L', pg_temp.id('RP'))
  ),
  'ok',
  'ラウンドを物理削除するトランザクションは検査を通る'
);

-- R0は番号を持たない所有者だけを持ち、R1は所有者を持たない。
select is(
  array[
    pg_temp.commit_check(
      pg_temp.insert_round('R0'),
      format('insert into public.round_owners (round_id, user_id) values (%L, %L)', pg_temp.id('R0'), pg_temp.id('E'))
    ),
    pg_temp.commit_check(pg_temp.insert_round('R1'))
  ],
  array['ok', '23514 round_owner_required'],
  '番号を持たない所有者も数え、所有者のいないラウンドは作れない'
);

set local role authenticated;
select pg_temp.act('A');
select is(
  pg_temp.commit_check(format('select public.leave_round(%L)', pg_temp.id('RL'))),
  '23514 round_owner_required',
  '所有者が自分だけのときは、ラウンドから外れられない'
);

select is(
  pg_temp.commit_check(format('select public.split_round(%L)', pg_temp.id('RL'))),
  '23514 round_owner_required',
  '所有者が自分だけのときは、ラウンドを分離できない'
);

select * from finish();

rollback;
