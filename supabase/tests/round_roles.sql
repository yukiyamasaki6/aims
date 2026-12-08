-- 所有者の不変条件と、所有者を加える・追加を取り消す振る舞いを確認する。
--   - 残るラウンドには所有者が1人以上いる。検査はコミットの時点で働くため、SET CONSTRAINTS ALL IMMEDIATEで発火させる
--   - 作成者は番号1の所有者になる。加えられた利用者は番号を持たない所有者で、チームを脱退しても所有者のままである
--   - 追加の取り消しは、最後の追加をした本人が、追加から15分以内に限る。最後の追加は、追加の日時ではなく記録の順で決まる
-- 利用者ごとの可否と、加える・外れる・削除の拒否はrpc_matrix.sql、削除の再送と削除済みの結果はrounds.sqlで固定している。

begin;

select plan(31);

create temp table rr_id (alias text primary key, id uuid not null);
insert into rr_id (alias, id) values
  ('A',  'a6000000-0000-0000-0000-000000000001'),
  ('B',  'a6000000-0000-0000-0000-000000000002'),
  ('E',  'a6000000-0000-0000-0000-000000000003'),
  ('T',  'a6000000-0000-0000-0000-000000000004'),
  ('U',  'a6000000-0000-0000-0000-000000000005'),
  ('V',  'a6000000-0000-0000-0000-000000000006'),
  ('W',  'a6000000-0000-0000-0000-000000000007'),
  ('RN', 'a6000000-0000-0000-0000-000000000101'),
  ('RA', 'a6000000-0000-0000-0000-000000000102'),
  ('RS', 'a6000000-0000-0000-0000-000000000103'),
  ('RP', 'a6000000-0000-0000-0000-000000000104'),
  ('R0', 'a6000000-0000-0000-0000-000000000105'),
  ('R1', 'a6000000-0000-0000-0000-000000000106'),
  ('RL', 'a6000000-0000-0000-0000-000000000107'),
  ('RC', 'a6000000-0000-0000-0000-000000000108'),
  ('RX', 'a6000000-0000-0000-0000-000000000109'),
  ('RZ', 'a6000000-0000-0000-0000-0000000001ff'),
  ('D',  'a6000000-0000-0000-0000-000000000201'),
  ('DC', 'a6000000-0000-0000-0000-000000000202'),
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

-- ラウンドの所有者を 利用者:番号 で別名の順に表す。番号が無ければ-。
create function pg_temp.owners(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias || ':' || coalesce(u.shooter_number::text, '-'), ',' order by i.alias), '')
  from public.round_owners u join rr_id i on i.id = u.user_id
  where u.round_id = pg_temp.id(p_round)
$$;

-- ラウンドの所有者の変更履歴を 種別/対象/番号/操作者 で記録した順に表す。
create function pg_temp.history(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(format('%s/%s/%s/%s', h.type, u.alias, coalesce(h.shooter_number::text, '-'), a.alias), ',' order by h.seq), '')
  from public.round_owner_events h
  left join rr_id u on u.id = h.user_id
  left join rr_id a on a.id = h.author_id
  where h.round_id = pg_temp.id(p_round)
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

create function pg_temp.add(p_round text, p_user text) returns text
language sql
as $$ select public.add_round_owner(pg_temp.id(p_round), pg_temp.id(p_user)) ->> 'applied' $$;

-- 追加の取り消しの結果。適用はok、効かない場合は理由。
create function pg_temp.cancel(p_round text, p_user text) returns text
language sql
as $$
  select case when (r ->> 'applied')::boolean then 'ok' else r ->> 'reason' end
  from public.cancel_round_owner_addition(pg_temp.id(p_round), pg_temp.id(p_user)) as r
$$;

-- 呼び出し元が今、追加を取り消せる所有者を、別名の順に表す。
create function pg_temp.cancellable(p_round text) returns text
language sql
as $$
  select coalesce(string_agg(i.alias, ',' order by i.alias), '')
  from unnest(public.cancellable_round_owner_ids(pg_temp.id(p_round))) as c(id)
  join rr_id i on i.id = c.id
$$;

-- 対象の追加の日時を、順を保ったままp_agoだけ過去へずらす。管理者の権限で呼ぶ。
create function pg_temp.age_addition(p_round text, p_user text, p_ago interval) returns void
language sql
as $$
  update public.round_owner_events set created_at = created_at - p_ago
  where round_id = pg_temp.id(p_round) and user_id = pg_temp.id(p_user) and type = 'ADDED'
$$;

-- RCの対象Vの追加の記録を、追加した回ごとの目印で覚える。
create temp table rr_addition (event_id uuid primary key, label text not null);

-- まだ覚えていないVの追加に、目印を付ける。
create function pg_temp.keep_addition(p_label text) returns void
language sql security definer
as $$
  insert into rr_addition (event_id, label)
  select event_id, p_label from public.round_owner_events
  where round_id = pg_temp.id('RC') and user_id = pg_temp.id('V') and type = 'ADDED'
    and event_id not in (select event_id from rr_addition)
$$;

-- Vの追加の日時を、同じ基準の時刻から、AとBの追加は指定した時間だけ前、それより前の追加は10分前にする。管理者の権限で呼ぶ。
create function pg_temp.set_addition_times(p_a_ago interval, p_b_ago interval) returns void
language sql
as $$
  with base as (select clock_timestamp() as t0)
  update public.round_owner_events e
  set created_at = base.t0 - case a.label when 'A' then p_a_ago when 'B' then p_b_ago else interval '10 minutes' end
  from rr_addition a, base
  where e.event_id = a.event_id
$$;

insert into auth.users (id) select id from rr_id where alias in ('A', 'B', 'E', 'T', 'U', 'V', 'W');

-- A、B、T、U、V、Wは同じチームのメンバーである。Eはどのチームにも所属しない。
update public.users set name = 'member' where id in (select id from rr_id where alias in ('A', 'B', 'T', 'U', 'V', 'W'));
insert into public.teams (id, name) values (pg_temp.id('T1'), 'Roles Team');
insert into public.team_members (team_id, user_id, role)
select pg_temp.id('T1'), pg_temp.id(v.usr), v.role
from (values ('A', 'admin'), ('B', 'member'), ('T', 'member'), ('U', 'member'), ('V', 'member'), ('W', 'member')) as v (usr, role);

-- RA: 所有者を加える確認用(所有者A、距離D)。RS: 所有者の交代用(Aは番号を持たない)。RP: 物理削除用。RL: 最後の所有者の脱退用。
-- RC: 追加の取り消し用(所有者はAとB、距離DC)。RX: 削除済み(所有者AとB)。
insert into public.rounds (id, name, date, format, bow_type, disabled_at)
select pg_temp.id(alias), alias, '2026-10-01', 'outdoor', 'recurve', case when alias = 'RX' then now() end
from rr_id where alias in ('RA', 'RS', 'RP', 'RL', 'RC', 'RX');
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values ('RA', 'A', 1), ('RS', 'A', null), ('RP', 'A', 1), ('RL', 'A', 1), ('RC', 'A', 1), ('RC', 'B', null), ('RX', 'A', 1), ('RX', 'B', null)) as v (round, usr, n);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
select pg_temp.id(v.distance), pg_temp.id(v.round), 'a', 70, 12, 3, (select id from public.target_faces order by id limit 1)
from (values ('D', 'RA'), ('DC', 'RC')) as v (distance, round);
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
select is(
  array[pg_temp.owners('RN'), pg_temp.history('RN')],
  array['A:1', 'ADDED/A/1/A'],
  'create_roundは、作成者を番号1の所有者にし、所有者の変更履歴に記録する'
);
select is(
  pg_temp.commit_check(format('select public.create_round(%L, %L, ''New'', ''2026-10-01'', ''outdoor'', ''recurve'', ''[]'')', pg_temp.ev(1), pg_temp.id('RN'))),
  'ok',
  '同じ引数の作成の再送は成功する'
);
select is(
  array[pg_temp.owners('RN'), pg_temp.history('RN')],
  array['A:1', 'ADDED/A/1/A'],
  '作成の再送は、所有者と所有者の変更履歴の行を増やさない'
);

select is(
  array[public.add_round_owner(pg_temp.id('RA'), pg_temp.id('T'))::text, pg_temp.owners('RA'), pg_temp.history('RA')],
  array['{"reason": null, "applied": true}', 'A:1,T:-', 'ADDED/T/-/A'],
  '同じチームのメンバーを加えると、番号を持たない所有者になり、追加を記録する'
);

select pg_temp.act('T');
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
-- 追加の取り消し
-- ============================================================

-- 対象UはAが追加し、番号2を持ち、番号2の矢がある。
select pg_temp.act('A');
select pg_temp.add('RC', 'U');
select public.set_round_owner_number(pg_temp.id('RC'), pg_temp.id('U'), '2');
select public.record_shots(jsonb_build_array(jsonb_build_object(
  'shot_event_id', pg_temp.ev(10), 'distance_id', pg_temp.id('DC'), 'end_number', 1, 'shot_number', 1,
  'score_str', '9', 'score_int', 9, 'shooter_number', 2
)));
select is(
  array[pg_temp.cancel('RC', 'U'), pg_temp.owners('RC'), pg_temp.history('RC')],
  array['ok', 'A:1,B:-', 'ADDED/U/-/A,NUMBER_CHANGED/U/2/A,ADD_CANCELLED/U/-/A'],
  '追加した本人が取り消すと、対象は所有者でなくなり、番号を持たない取り消しを記録する'
);
select is(
  (select string_agg(shooter_number || ':' || score_str, ',') from public.shots where distance_id = pg_temp.id('DC') and disabled_at is null),
  '2:9',
  '追加の取り消しの後も、矢はその番号のまま残る'
);

-- 15分の境界。Vは14分50秒前、Wは15分10秒前の追加にする。
select pg_temp.add('RC', 'V');
select pg_temp.add('RC', 'W');
reset role;
select pg_temp.age_addition('RC', 'V', interval '14 minutes 50 seconds');
select pg_temp.age_addition('RC', 'W', interval '15 minutes 10 seconds');
set local role authenticated;
-- Bの追加(U)は期限内で、Aの一覧に出ない。
select pg_temp.act('B');
select pg_temp.add('RC', 'U');
select pg_temp.act('A');
select is(
  pg_temp.cancellable('RC'),
  'V',
  '取り消せる所有者は、自分の追加のうち15分以内の対象だけで、期限を過ぎた追加、他人の追加、自分は出ない'
);
select is(
  array[pg_temp.cancel('RC', 'W'), pg_temp.owners('RC')],
  array['EXPIRED', 'A:1,B:-,U:-,V:-,W:-'],
  '15分10秒前の追加は取り消せず、所有者は変わらない'
);
select is(
  array[pg_temp.cancel('RC', 'V'), pg_temp.owners('RC')],
  array['ok', 'A:1,B:-,U:-,W:-'],
  '14分50秒前の追加は取り消せる'
);

-- 追加した本人
select is(pg_temp.cancel('RC', 'A'), 'NOT_ADDER', '呼び出し元自身の追加は取り消せない');
select pg_temp.keep_addition('earlier');
select pg_temp.add('RC', 'V');
select pg_temp.keep_addition('A');
select is(pg_temp.cancel('RC', 'V'), 'ok', '追加し直した対象は、その追加から15分以内なら取り消せる');
select pg_temp.act('B');
select pg_temp.add('RC', 'V');
select pg_temp.keep_addition('B');
reset role;
select pg_temp.set_addition_times(interval '2 minutes', interval '2 minutes');
set local role authenticated;
select pg_temp.act('B');
select is(pg_temp.cancellable('RC'), 'U,V', '追加の日時が同じでも、別の所有者が追加し直すと、新しい追加者の取り消せる所有者になる');
select pg_temp.act('A');
select is(pg_temp.cancellable('RC'), '', '追加の日時が同じでも、別の所有者が追加し直した対象は、元の追加者の取り消せる所有者に出ない');
select is(pg_temp.cancel('RC', 'V'), 'NOT_ADDER', '追加の日時が同じでも、元の追加者は、別の所有者が追加し直した対象を取り消せない');
select pg_temp.act('B');
select is(pg_temp.cancel('RC', 'V'), 'ok', '追加の日時が同じでも、新しい追加者は取り消せる');

-- もう一度、Aが追加して取り消し、Bが追加し直す。後に記録したBの追加の日時を、Aの追加より前にする。
reset role;
update rr_addition set label = 'earlier';
set local role authenticated;
select pg_temp.act('A');
select pg_temp.add('RC', 'V');
select pg_temp.keep_addition('A');
-- pg_temp.cancelの戻り値のokはTAPの行と読まれるため、準備ではRPCを直接呼ぶ。
select public.cancel_round_owner_addition(pg_temp.id('RC'), pg_temp.id('V'));
select pg_temp.act('B');
select pg_temp.add('RC', 'V');
select pg_temp.keep_addition('B');
reset role;
select pg_temp.set_addition_times(interval '2 minutes', interval '5 minutes');
set local role authenticated;
select pg_temp.act('B');
select is(pg_temp.cancellable('RC'), 'U,V', '追加の日時が記録の順と逆でも、別の所有者が追加し直すと、新しい追加者の取り消せる所有者になる');
select pg_temp.act('A');
select is(pg_temp.cancellable('RC'), '', '追加の日時が記録の順と逆でも、別の所有者が追加し直した対象は、元の追加者の取り消せる所有者に出ない');
select is(pg_temp.cancel('RC', 'V'), 'NOT_ADDER', '追加の日時が記録の順と逆でも、元の追加者は、別の所有者が追加し直した対象を取り消せない');
select pg_temp.act('B');
select is(pg_temp.cancel('RC', 'V'), 'ok', '追加の日時が記録の順と逆でも、新しい追加者は取り消せる');

-- 判定の順
select pg_temp.act('E');
select is(pg_temp.cancel('RZ', 'U'), 'MISSING', '非所有者でも、無いラウンドはMISSINGになる');
select throws_ok(
  format('select public.cancel_round_owner_addition(%L, %L)', pg_temp.id('RX'), pg_temp.id('B')),
  'PT403', null,
  '非所有者の削除済みのラウンドへの取り消しは、権限の拒否になる'
);
select pg_temp.act('A');
select is(pg_temp.cancel('RX', 'E'), 'DISABLED', '所有者の削除済みのラウンドへの取り消しは、対象が所有者でなくてもDISABLEDになる');
reset role;
select pg_temp.age_addition('RC', 'U', interval '15 minutes 10 seconds');
set local role authenticated;
select pg_temp.act('A');
select is(pg_temp.cancel('RC', 'U'), 'NOT_ADDER', '他人が追加して15分を過ぎた対象は、NOT_ADDERになる');
select pg_temp.act('B');
select is(pg_temp.cancel('RC', 'U'), 'EXPIRED', '追加した本人が15分を過ぎて取り消すと、EXPIREDになる');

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

-- R0は番号を持たない所有者だけを持ち、R1は所有者を持たない。
select is(
  array[
    pg_temp.commit_check(
      pg_temp.insert_round('R0'),
      format('insert into public.round_owners (round_id, user_id) values (%L, %L)', pg_temp.id('R0'), pg_temp.id('E'))
    ),
    pg_temp.commit_check(pg_temp.insert_round('R1'))
  ],
  array['ok', '23514'],
  '番号を持たない所有者も数え、所有者のいないラウンドは作れない'
);

set local role authenticated;
select pg_temp.act('A');
select is(
  pg_temp.commit_check(format('select public.leave_round(%L)', pg_temp.id('RL'))),
  '23514',
  '所有者が自分だけのときは、ラウンドから外れられない'
);
select is(
  array[pg_temp.owners('RL'), pg_temp.history('RL')],
  array['A:1', ''],
  '拒否された脱退は、所有者と所有者の変更履歴を変えない'
);

select * from finish();

rollback;
