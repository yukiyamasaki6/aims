-- 所有者の不変条件と、所有者を加える振る舞いを確認する。
--   - 残るラウンドには所有者が1人以上いる。検査はコミットの時点で働くため、SET CONSTRAINTS ALL IMMEDIATEで発火させる
--   - 加えられた利用者は番号を持たない所有者で、チームを脱退しても所有者のままである
-- 利用者ごとの可否と、加える・外れる・削除の拒否はrpc_matrix.sql、削除の再送と削除済みの結果はrounds.sqlで固定している。

begin;

select plan(11);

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

-- 文を順に実行してから、コミットの時点の検査を発火させる。拒否されたときはSQLSTATEを返して全て取り消し、通ったときはokを返す。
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
  return sqlstate;
end;
$$;

-- ラウンドの所有者を別名の順に、射手を 番号:利用者 で番号順に表す。
create function pg_temp.members(p_round text) returns text
language sql security definer
as $$
  select 'owners=' || coalesce((
      select string_agg(i.alias, ',' order by i.alias)
      from public.round_owners u join rr_id i on i.id = u.user_id
      where u.round_id = pg_temp.id(p_round)
    ), '') || ' shooters=' || coalesce((
      select string_agg(s.shooter_number || ':' || coalesce(i.alias, '-'), ',' order by s.shooter_number)
      from public.round_shooters s left join rr_id i on i.id = s.user_id
      where s.round_id = pg_temp.id(p_round)
    ), '')
$$;

-- ラウンドの射手の版を 番号@版 で、射手の変更履歴を 種別/番号/利用者/操作のID/操作者@版 で表す。
create function pg_temp.shooter_history(p_round text) returns text
language sql security definer
as $$
  select 'versions=' || coalesce((
      select string_agg(s.shooter_number || '@' || s.revision, ',' order by s.shooter_number)
      from public.round_shooters s where s.round_id = pg_temp.id(p_round)
    ), '') || ' history=' || coalesce((
      select string_agg(format('%s/%s/%s/%s/%s@%s', h.type, h.shooter_number, u.alias, h.event_id, a.alias, h.revision), ',' order by h.shooter_number, h.revision)
      from public.round_shooter_events h
      left join rr_id u on u.id = h.user_id
      left join rr_id a on a.id = h.author_id
      where h.round_id = pg_temp.id(p_round)
    ), '')
$$;

create function pg_temp.insert_round(p_round text) returns text
language sql stable
as $$
  select format(
    'insert into public.rounds (id, name, date, format, bow_type) values (%L, %L, ''2026-10-01'', ''outdoor'', ''recurve'')',
    pg_temp.id(p_round), p_round
  )
$$;

insert into auth.users (id) select id from rr_id where alias in ('A', 'B', 'E', 'T');

-- TはAと同じチームのメンバーである。
update public.users set name = 'member' where id in (pg_temp.id('A'), pg_temp.id('T'));
insert into public.teams (id, name) values (pg_temp.id('T1'), 'Roles Team');
insert into public.team_members (team_id, user_id, role) values
  (pg_temp.id('T1'), pg_temp.id('A'), 'admin'),
  (pg_temp.id('T1'), pg_temp.id('T'), 'member');

-- RA: 所有者を加える確認用(所有者A、距離D)。RS: 所有者の交代用(Aは番号を持たない)。RP: 物理削除用。RL: 最後の所有者の脱退用。
insert into public.rounds (id, name, date, format, bow_type)
select pg_temp.id(alias), alias, '2026-10-01', 'outdoor', 'recurve' from rr_id where alias in ('RA', 'RS', 'RP', 'RL');
insert into public.round_owners (round_id, user_id)
select pg_temp.id(v.round), pg_temp.id(v.usr)
from (values ('RA', 'A'), ('RS', 'A'), ('RP', 'A'), ('RL', 'A')) as v (round, usr);
insert into public.round_shooters (round_id, shooter_number, user_id)
select pg_temp.id(v.round), 1, pg_temp.id('A') from (values ('RA'), ('RP'), ('RL')) as v (round);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id('D'), pg_temp.id('RA'), 'a', 70, 12, 3, (select id from public.target_faces order by id limit 1));
set constraints all immediate;
set constraints all deferred;

-- ============================================================
-- 作成と所有者を加える
-- ============================================================

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('A')::text, true);

select is(
  pg_temp.commit_check(format('select public.create_round(%L, %L, ''New'', ''2026-10-01'', ''outdoor'', ''recurve'', ''[]'', %L)', pg_temp.ev(1), pg_temp.id('RN'), pg_temp.ev(3))),
  'ok',
  'create_roundで作ったラウンドは、所有者の検査を通る'
);
select is(
  array[pg_temp.members('RN'), pg_temp.shooter_history('RN')],
  array['owners=A shooters=1:A', 'versions=1@1 history=CREATED/1/A/' || pg_temp.ev(3) || '/A@1'],
  'create_roundは、作成者を射手1の所有者にし、射手の変更履歴に記録する'
);
select is(
  pg_temp.commit_check(format('select public.create_round(%L, %L, ''New'', ''2026-10-01'', ''outdoor'', ''recurve'', ''[]'', %L)', pg_temp.ev(1), pg_temp.id('RN'), pg_temp.ev(3))),
  'ok',
  '同じ引数の作成の再送は成功する'
);
select is(
  array[pg_temp.members('RN'), pg_temp.shooter_history('RN')],
  array['owners=A shooters=1:A', 'versions=1@1 history=CREATED/1/A/' || pg_temp.ev(3) || '/A@1'],
  '作成の再送は、所有者、射手、射手の変更履歴の行を増やさない'
);

select is(
  array[public.add_round_owner(pg_temp.id('RA'), pg_temp.id('T'))::text, pg_temp.members('RA')],
  array['{"reason": null, "applied": true, "revision": null}', 'owners=A,T shooters=1:A'],
  '同じチームのメンバーを加えると、所有者の行だけが増え、加えられた人は番号を持たない所有者になる'
);

select set_config('request.jwt.claim.sub', pg_temp.id('T')::text, true);
select public.remove_team_member(pg_temp.id('T1'), pg_temp.id('T'));
select is(
  array[
    public.record_shots(jsonb_build_array(jsonb_build_object(
      'shot_event_id', pg_temp.ev(2), 'distance_id', pg_temp.id('D'), 'end_number', 1, 'shot_number', 1,
      'score_str', '9', 'score_int', 9, 'shooter_number', 1
    ))) -> 0 ->> 'applied',
    pg_temp.members('RA')
  ],
  array['true', 'owners=A,T shooters=1:A'],
  '加えられた人は、チームを脱退しても所有者のまま記録できる'
);

reset role;

-- ============================================================
-- 所有者の不変条件
-- ============================================================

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

-- R0は番号を持たない所有者だけ、R1は紐づかない射手だけを持つ。
select is(
  array[
    pg_temp.commit_check(
      pg_temp.insert_round('R0'),
      format('insert into public.round_owners (round_id, user_id) values (%L, %L)', pg_temp.id('R0'), pg_temp.id('E'))
    ),
    pg_temp.commit_check(
      pg_temp.insert_round('R1'),
      format('insert into public.round_shooters (round_id, shooter_number) values (%L, 1)', pg_temp.id('R1'))
    )
  ],
  array['ok', '23514'],
  '番号を持たない所有者も数え、所有者のいないラウンドは作れない'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('A')::text, true);
select is(
  pg_temp.commit_check(format('select public.leave_round(%L, %L)', pg_temp.ev(4), pg_temp.id('RL'))),
  '23514',
  '所有者が自分だけのときは、ラウンドから外れられない'
);
select is(
  array[pg_temp.members('RL'), pg_temp.shooter_history('RL')],
  array['owners=A shooters=1:A', 'versions=1@1 history='],
  '拒否された脱退は、所有者、射手、射手の変更履歴を変えない'
);

select * from finish();

rollback;
