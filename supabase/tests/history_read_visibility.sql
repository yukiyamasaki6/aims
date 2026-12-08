-- 所有者でない利用者がラウンドを読める範囲を、利用者の視点ごとの行の数で確認する。
--   - 所有者の1人と同じチームのメンバーは、そのラウンドの全ての表の全ての行を読める。番号を持たない所有者も含む
--   - 読めるかは、今の所属と今の所有者で決まり、所有者の射手の番号では変わらない
--   - 持ち主の権限で読む履歴の関数も、同じ視点と所属の変化で、読める完了のラウンドだけを返す
-- 所有者、所有者でない利用者とだけ同じチームの利用者、利用者IDなし、anonの読み取りと、書き込みの拒否はrls_matrix.sqlで固定している。

begin;

select plan(17);

create temp table hv_id (alias text primary key, id uuid not null);
insert into hv_id (alias, id) values
  ('S1', 'd0000000-0000-0000-0000-000000000001'),
  ('S2', 'd0000000-0000-0000-0000-000000000002'),
  ('E',  'd0000000-0000-0000-0000-000000000003'),
  ('MX', 'd0000000-0000-0000-0000-000000000004'),
  ('MY', 'd0000000-0000-0000-0000-000000000005'),
  ('U',  'd0000000-0000-0000-0000-000000000006'),
  ('ME', 'd0000000-0000-0000-0000-000000000007'),
  ('RI', 'd0000000-0000-0000-0000-000000000101'),
  ('RC', 'd0000000-0000-0000-0000-000000000102'),
  ('O1', 'd0000000-0000-0000-0000-000000000103'),
  ('O2', 'd0000000-0000-0000-0000-000000000104'),
  ('TX', 'd0000000-0000-0000-0000-000000000201'),
  ('TY', 'd0000000-0000-0000-0000-000000000202'),
  ('TE', 'd0000000-0000-0000-0000-000000000203');

grant select on hv_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from hv_id where alias = p_alias $$;

-- 呼び出した権限で見える行を、表とラウンドごとの数で返す。
create function pg_temp.seen() returns text
language sql
as $$
  select coalesce(string_agg(t.tbl || ':' || i.alias || '=' || t.n, ' ' order by t.tbl, i.alias), '')
  from (
    select 'rounds' as tbl, id as round_id, count(*) as n from public.rounds group by id
    union all select 'round_owners', round_id, count(*) from public.round_owners group by round_id
    union all select 'distances', round_id, count(*) from public.distances group by round_id
    union all select 'shots', round_id, count(*) from public.shots group by round_id
    union all select 'round_events', round_id, count(*) from public.round_events group by round_id
    union all select 'distance_events', round_id, count(*) from public.distance_events group by round_id
    union all select 'shot_events', round_id, count(*) from public.shot_events group by round_id
    union all select 'round_owner_events', round_id, count(*) from public.round_owner_events group by round_id
  ) t
  join hv_id i on i.id = t.round_id
$$;

-- 指定したラウンドの全ての行の数を、RLSを受けずに同じ形で返す。
create function pg_temp.full_rows(p_rounds text[]) returns text
language sql security definer
as $$
  select coalesce(string_agg(part, ' ' order by split_part(part, ':', 1), part), '')
  from regexp_split_to_table(pg_temp.seen(), ' ') as part
  where split_part(split_part(part, ':', 2), '=', 1) = any (p_rounds)
$$;

-- 履歴の関数history_rounds、rounds_listの返すラウンドと、読めるラウンド（自分か、同じチームのメンバーが所有者のラウンド。表の結合で直接書く）のうち完了・無効でないものを、「history|rounds_list|読める」で返す。
-- 持ち主の権限で読む関数が、現在の所属で読める範囲だけを返すことを確かめる。
create function pg_temp.readable_completed() returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias, ',' order by i.alias), '')
  from public.rounds r join hv_id i on i.id = r.id
  where r.status = 'completed' and r.disabled_at is null
    and exists (
      select 1 from public.round_owners ro
      where ro.round_id = r.id
        and (
          ro.user_id = auth.uid()
          or exists (
            select 1 from public.team_members mate
            join public.team_members mine on mine.team_id = mate.team_id
            where mate.user_id = ro.user_id and mine.user_id = auth.uid()
          )
        )
    )
$$;

-- history_roundsはauthenticatedが直接呼べないため、持ち主の権限で呼ぶ（判定は呼び出し元の利用者IDによる）。
-- 所有者には全ての利用者（hv_idの全ID）を指定し、利用者で絞り込まない。
create function pg_temp.history_rounds_aliases() returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias, ',' order by i.alias), '')
  from public.history_rounds(null, null, null, null, null, (select array_agg(id) from hv_id)) h join hv_id i on i.id = h.id
$$;

create function pg_temp.history() returns text
language sql
as $$
  select
    pg_temp.history_rounds_aliases()
    || '|' ||
    (select coalesce(string_agg(i.alias, ',' order by i.alias), '')
     from jsonb_array_elements(public.rounds_list((select array_agg(id) from hv_id), 'desc', null, null, null, null, 100) -> 'rounds') as e(v) join hv_id i on i.id = (e.v ->> 'id')::uuid)
    || '|' || pg_temp.readable_completed()
$$;

insert into auth.users (id) select id from hv_id where alias in ('S1', 'S2', 'E', 'MX', 'MY', 'U', 'ME');
update public.users set name = i.alias from hv_id i where users.id = i.id;

-- チームTXはS1とMX、チームTYはS2とMY、チームTEは番号を持たない所有者EとME。Uはどのチームにも所属しない。
insert into public.teams (id, name) values (pg_temp.id('TX'), 'X'), (pg_temp.id('TY'), 'Y'), (pg_temp.id('TE'), 'E');
insert into public.team_members (team_id, user_id, role)
select pg_temp.id(v.team), pg_temp.id(v.usr), v.role
from (values
  ('TX', 'S1', 'admin'), ('TX', 'MX', 'member'), ('TY', 'S2', 'admin'), ('TY', 'MY', 'member'), ('TE', 'E', 'admin'), ('TE', 'ME', 'member')
) as v (team, usr, role);
insert into public.team_invites (team_id, code) values (pg_temp.id('TX'), 'VisibilityTeamX1');

-- RI(入力中)とRC(完了): 所有者S1は番号1、S2は番号2を持ち、Eは番号を持たない。矢の番号3はどの所有者も持たない。
-- O1: 所有者はS1だけ。O2: 所有者はS2だけ。
insert into public.rounds (id, name, date, format, bow_type, status)
select pg_temp.id(v.round), v.round, '2026-10-01', 'outdoor', 'recurve', v.status
from (values ('RI', 'in_progress'), ('RC', 'completed'), ('O1', 'completed'), ('O2', 'completed')) as v (round, status);
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values
  ('RI', 'S1', 1), ('RI', 'S2', 2), ('RI', 'E', null), ('RC', 'S1', 1), ('RC', 'S2', 2), ('RC', 'E', null), ('O1', 'S1', 1), ('O2', 'S2', 1)
) as v (round, usr, n);

-- 検証データは屋外の形(12エンド×3射)にし、矢は射手ごとに1本置く。
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
select gen_random_uuid(), pg_temp.id(r), 'a', 70, 12, 3, 'a1000000-0000-0000-0000-000000000001'
from unnest(array['RI', 'RC', 'O1', 'O2']) as r;
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
select d.round_id, d.id, 1, v.n, v.n, '9', 9
from (values ('RI', 1), ('RI', 2), ('RI', 3), ('RC', 1), ('RC', 2), ('RC', 3), ('O1', 1), ('O2', 1)) as v (round, n)
join public.distances d on d.round_id = pg_temp.id(v.round);
insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type)
select gen_random_uuid(), r.id, 'CREATED', pg_temp.id('E'), r.name, r.date, r.format, r.bow_type
from public.rounds r where r.id in (select id from hv_id);
insert into public.round_owner_events (round_id, user_id, author_id, type, shooter_number)
select o.round_id, o.user_id, pg_temp.id('E'), 'ADDED', o.shooter_number
from public.round_owners o where o.round_id in (select id from hv_id);
insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id)
select gen_random_uuid(), d.round_id, d.id, 'CREATED', pg_temp.id('E'), 'a', 70, true, 12, 3, d.target_face_id
from public.distances d where d.round_id in (select id from hv_id);
insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number, score_str, score_int, set_fields)
select gen_random_uuid(), s.round_id, s.distance_id, s.end_number, s.shot_number, 'RECORDED', pg_temp.id('E'), s.shooter_number, '9', 9, array['score', 'shooter_number']
from public.shots s where s.round_id in (select id from hv_id);

set constraints all immediate;
set constraints all deferred;

select is(
  (select count(*) from regexp_split_to_table(pg_temp.full_rows(array['RI', 'RC']), ' ')),
  16::bigint,
  '前提: 入力中と完了の対象のラウンドは、8つの表の全てに行を持つ'
);

-- ============================================================
-- 所有者の1人と同じチームのメンバー
-- ============================================================

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('MX')::text, true);
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC', 'O1']),
  '所有者S1と同じチームのメンバーは、入力中と完了の対象のラウンドの全体を読め、他方の所有者だけのラウンドは読めない'
);

select is(pg_temp.history(), 'O1,RC|O1,RC|O1,RC', '所有者S1の仲間: 履歴の関数は読める完了のラウンドだけを返す');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('MY')::text, true);
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC', 'O2']),
  '所有者S2と同じチームのメンバーは、入力中と完了の対象のラウンドの全体を読め、他方の所有者だけのラウンドは読めない'
);

select is(pg_temp.history(), 'O2,RC|O2,RC|O2,RC', '所有者S2の仲間: 履歴の関数は読める完了のラウンドだけを返す');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('ME')::text, true);
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC']),
  '番号を持たない所有者Eだけと同じチームのメンバーは、入力中と完了の対象のラウンドの全体を読め、Eが所有者でないラウンドは読めない'
);

select is(pg_temp.history(), 'RC|RC|RC', '番号を持たない所有者の仲間: 履歴の関数は読める完了のラウンドだけを返す');

select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
select is(pg_temp.history(), 'RC|RC|RC', '番号を持たない所有者: 履歴の関数は読める完了のラウンドだけを返す');

-- ============================================================
-- 今の所属と今の所有者
-- ============================================================

-- Uは、ラウンドRIより後にチームTXへ加入し、脱退し、加入し直す。
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('U')::text, true);
select is(pg_temp.history(), '||', '加入の前: 履歴の関数は1件も返さない');

select public.join_team('VisibilityTeamX1');
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC', 'O1']),
  '所有者のチームに加入すると、加入の前からあるラウンドを読める'
);
select is(pg_temp.history(), 'O1,RC|O1,RC|O1,RC', '加入の後: 履歴の関数は読める完了のラウンドを返す');

select public.remove_team_member(pg_temp.id('TX'), pg_temp.id('U'));
select is(pg_temp.seen(), '', '脱退すると読めない');
select is(pg_temp.history(), '||', '脱退の直後: 履歴の関数は1件も返さない');

select public.join_team('VisibilityTeamX1');
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC', 'O1']),
  '加入し直すと読める'
);
select is(pg_temp.history(), 'O1,RC|O1,RC|O1,RC', '再加入の後: 履歴の関数は読める完了のラウンドを返す');

-- 所有者Eが、RIのS1の番号を外す。S1は所有者のままである。
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
select public.set_round_owner_number(pg_temp.id('RI'), pg_temp.id('S1'), null);
select set_config('request.jwt.claim.sub', pg_temp.id('U')::text, true);
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RI', 'RC', 'O1']),
  '所有者の番号を外しても、所有者のS1のチームからはラウンドを引き続き読める'
);

-- 続けて、S1がRIの所有者を抜ける。
select set_config('request.jwt.claim.sub', pg_temp.id('S1')::text, true);
select public.leave_round(pg_temp.id('RI'));
select set_config('request.jwt.claim.sub', pg_temp.id('U')::text, true);
select is(
  pg_temp.seen(),
  pg_temp.full_rows(array['RC', 'O1']),
  '所有者を抜けると、その利用者のチームを通してはそのラウンドを読めず、ほかのラウンドは読める'
);

reset role;
select * from finish();

rollback;
