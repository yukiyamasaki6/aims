-- 射手の番号と、所有者の番号の変更を確認する。
--   - 射手の番号は所有者、矢、矢の変更履歴、所有者の変更履歴のどれでも1〜4である。番号を持てる所有者はラウンドの中で1人である
--   - 矢の番号は事前の登録を要らず、どの所有者も持たない番号でも記録できる
--   - set_round_owner_numberは、番号の形の拒否を認可と存在の確認より先に行い、効いた変更だけを所有者の変更履歴に記録し、矢を書き換えない
-- 利用者ごとの可否、再送、5と拒否を含む一括はrpc_matrix.sql、追加と追加の取り消しはround_roles.sqlで固定している。

begin;

select plan(45);

create temp table sh_id (alias text primary key, id uuid not null);
insert into sh_id (alias, id) values
  ('A',  'a5000000-0000-0000-0000-000000000001'),
  ('B',  'a5000000-0000-0000-0000-000000000002'),
  ('E',  'a5000000-0000-0000-0000-000000000003'),
  ('N',  'a5000000-0000-0000-0000-000000000004'),
  ('R',  'a5000000-0000-0000-0000-000000000101'),
  ('R2', 'a5000000-0000-0000-0000-000000000102'),
  ('RX', 'a5000000-0000-0000-0000-000000000103'),
  ('RC', 'a5000000-0000-0000-0000-000000000105'),
  ('RZ', 'a5000000-0000-0000-0000-0000000001ff'),
  ('D1', 'a5000000-0000-0000-0000-000000000201'),
  ('DC', 'a5000000-0000-0000-0000-000000000202');

grant select on sh_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from sh_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('a5000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

-- 記録の要素。射手番号はJSONの値をそのまま入れ、SQLのNULLはキーを省く。
create function pg_temp.rec(p_event int, p_distance text, p_end int, p_number int, p_shooter jsonb) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'shot_event_id', pg_temp.ev(p_event), 'distance_id', pg_temp.id(p_distance),
    'end_number', p_end, 'shot_number', p_number, 'score_str', '9', 'score_int', 9
  ) || case when p_shooter is null then '{}'::jsonb else jsonb_build_object('shooter_number', p_shooter) end
$$;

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

-- 文を実行して結果を取り消し、拒否されたときはSQLSTATE、受け付けたときはokを返す。
create function pg_temp.probe(p_sql text) returns text
language plpgsql
as $$
begin
  execute p_sql;
  raise exception using errcode = 'PTOKK';
exception
  when sqlstate 'PTOKK' then return 'ok';
  when others then return sqlstate;
end;
$$;

create function pg_temp.record_code(p_shots jsonb) returns text
language sql
as $$ select pg_temp.code(format('select public.record_shots(%L::jsonb)', p_shots)) $$;

-- 番号の変更の結果。適用はok、効かない場合は理由、拒否はSQLSTATE。p_numberはSQLの式で指定する。
create function pg_temp.set_number(p_round text, p_user text, p_number text) returns text
language plpgsql
as $$
declare
  v_result jsonb;
begin
  execute format('select public.set_round_owner_number(%L, %L, %s)', pg_temp.id(p_round), pg_temp.id(p_user), p_number)
  into v_result;
  return case when (v_result ->> 'applied')::boolean then 'ok' else v_result ->> 'reason' end;
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.act(p_user text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_user)::text, true) $$;

-- ラウンドの所有者を 利用者:番号 で別名の順に表す。番号が無ければ-。
-- 同じ文の中で先に呼んだ操作の結果を読むため、以下の読み取りはvolatile(既定)にする。
create function pg_temp.owners(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias || ':' || coalesce(u.shooter_number::text, '-'), ' ' order by i.alias), '')
  from public.round_owners u join sh_id i on i.id = u.user_id
  where u.round_id = pg_temp.id(p_round)
$$;

-- ラウンドの所有者の変更履歴を 種別/対象/番号/操作者 で記録した順に表す。
create function pg_temp.history(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(format('%s/%s/%s/%s', h.type, u.alias, coalesce(h.shooter_number::text, '-'), a.alias), ' ' order by h.created_at), '')
  from public.round_owner_events h
  left join sh_id u on u.id = h.user_id
  left join sh_id a on a.id = h.author_id
  where h.round_id = pg_temp.id(p_round)
$$;

-- 所有者の行と所有者の変更履歴の指紋。
create function pg_temp.owner_state() returns text
language sql security definer
as $$
  select md5(
    coalesce((select string_agg(to_jsonb(u)::text, ',' order by u.round_id, u.user_id) from public.round_owners u), '')
    || '|' || coalesce((select string_agg(to_jsonb(h)::text, ',' order by h.event_id) from public.round_owner_events h), '')
  )
$$;

-- 矢、矢の履歴、ラウンド(revisionを含む)、ラウンドの履歴の指紋。
create function pg_temp.score_state() returns text
language sql security definer
as $$
  select md5(
    coalesce((select string_agg(to_jsonb(s)::text, ',' order by s.distance_id, s.end_number, s.shot_number) from public.shots s), '')
    || '|' || coalesce((select string_agg(to_jsonb(e)::text, ',' order by e.event_id) from public.shot_events e), '')
    || '|' || coalesce((select string_agg(to_jsonb(r)::text, ',' order by r.id) from public.rounds r), '')
    || '|' || coalesce((select string_agg(to_jsonb(v)::text, ',' order by v.event_id) from public.round_events v), '')
  )
$$;

create temp table sh_state (n text primary key, v text not null);
grant select, insert on sh_state to authenticated;

insert into auth.users (id) select id from sh_id where alias in ('A', 'B', 'E', 'N');

-- R: 所有者A(番号1)、B(番号2)、E(番号なし)。R2: 所有者N(番号1)。RX: 削除済みのラウンド(所有者A)。
-- RC: 制約の確認用(所有者A、B、E。どれも番号なし)。
insert into public.rounds (id, name, date, format, bow_type, disabled_at)
select pg_temp.id(v.round), v.round, '2026-10-01', 'outdoor', 'recurve', case when v.round = 'RX' then now() end
from (values ('R'), ('R2'), ('RX'), ('RC')) as v (round);
insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values
  ('R', 'A', 1), ('R', 'B', 2), ('R', 'E', null), ('R2', 'N', 1), ('RX', 'A', 1),
  ('RC', 'A', null), ('RC', 'B', null), ('RC', 'E', null)
) as v (round, usr, n);
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
select pg_temp.id(v.d), pg_temp.id(v.round), 'a', 70, 12, 3, (select id from public.target_faces order by id limit 1)
from (values ('D1', 'R'), ('DC', 'RC')) as v (d, round);
set constraints all immediate;
set constraints all deferred;

-- ============================================================
-- 番号の範囲と一意の制約
-- ============================================================

select is(
  (select string_agg(n || '=' || pg_temp.probe(format(
      'update public.round_owners set shooter_number = %s where round_id = %L and user_id = %L', n, pg_temp.id('RC'), pg_temp.id('A'))), ' ' order by n)
    from unnest(array[0, 1, 4, 5]) as n),
  '0=23514 1=ok 4=ok 5=23514',
  'round_ownersの射手の番号は1〜4だけを持てる'
);
select is(
  (select string_agg(n || '=' || pg_temp.probe(format(
      'insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values (%L, %L, 1, 1, %s, ''9'', 9)',
      pg_temp.id('RC'), pg_temp.id('DC'), n)), ' ' order by n)
    from unnest(array[0, 1, 4, 5]) as n),
  '0=23514 1=ok 4=ok 5=23514',
  'shotsの射手の番号は1〜4だけを持てる'
);
select is(
  (select string_agg(n || '=' || pg_temp.probe(format(
      'insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision, shooter_number, score_str, score_int, set_fields) values (gen_random_uuid(), %L, %L, 1, 1, ''RECORDED'', %L, 1, %s, ''9'', 9, array[''score'', ''shooter_number''])',
      pg_temp.id('RC'), pg_temp.id('DC'), pg_temp.id('A'), n)), ' ' order by n)
    from unnest(array[0, 1, 4, 5]) as n),
  '0=23514 1=ok 4=ok 5=23514',
  'shot_eventsの射手の番号は1〜4だけを持てる'
);
select is(
  (select string_agg(n || '=' || pg_temp.probe(format(
      'insert into public.round_owner_events (round_id, user_id, author_id, type, shooter_number) values (%L, %L, %L, ''NUMBER_CHANGED'', %s)',
      pg_temp.id('RC'), pg_temp.id('A'), pg_temp.id('A'), n)), ' ' order by n)
    from unnest(array[0, 1, 4, 5]) as n),
  '0=23514 1=ok 4=ok 5=23514',
  'round_owner_eventsの射手の番号は1〜4だけを持てる'
);

update public.round_owners set shooter_number = 1 where round_id = pg_temp.id('RC') and user_id = pg_temp.id('A');
select is(
  pg_temp.probe(format('update public.round_owners set shooter_number = 1 where round_id = %L and user_id = %L', pg_temp.id('RC'), pg_temp.id('B'))),
  '23505',
  '同じラウンドの同じ番号を、2人の所有者は持てない'
);
select is(
  pg_temp.owners('RC'),
  'A:1 B:- E:-',
  '番号を持たない所有者は、同じラウンドに複数いられる'
);
select is(
  (select count(*) from public.round_owners where shooter_number = 1 and round_id in (pg_temp.id('R'), pg_temp.id('R2'), pg_temp.id('RC'))),
  3::bigint,
  '別のラウンドの所有者は、同じ番号を持てる'
);

-- ============================================================
-- 矢の番号は登録不要
-- ============================================================

insert into sh_state values ('owners', pg_temp.owner_state());
set local role authenticated;
select pg_temp.act('A');

select is(
  public.record_shots(jsonb_build_array(pg_temp.rec(1, 'D1', 1, 1, '4'))) -> 0 ->> 'applied',
  'true',
  'どの所有者も持たない番号4の矢を記録できる'
);
select is(
  public.clear_shots(jsonb_build_array(jsonb_build_object(
    'shot_event_id', pg_temp.ev(2), 'distance_id', pg_temp.id('D1'), 'end_number', 1, 'shot_number', 1))) -> 0 ->> 'applied',
  'true',
  'どの所有者も持たない番号の矢をクリアできる'
);
select is(
  array[
    (select shooter_number || '/' || (disabled_at is not null)::text from public.shots where distance_id = pg_temp.id('D1') and end_number = 1 and shot_number = 1),
    (select string_agg(type || '/' || shooter_number, ' ' order by revision) from public.shot_events where distance_id = pg_temp.id('D1'))
  ],
  array['4/true', 'RECORDED/4 CLEARED/4'],
  '矢と矢の変更履歴は、その番号を持つ'
);
select is(pg_temp.owner_state(), (select v from sh_state where n = 'owners'), '矢の記録とクリアは、所有者の行と所有者の変更履歴を変えない');

-- ============================================================
-- record_shotsの番号
-- ============================================================

select is(pg_temp.record_code(jsonb_build_array(pg_temp.rec(11, 'D1', 2, 1, '1'))), 'ok', 'record_shots: 番号1を受け付ける');
select is(pg_temp.record_code(jsonb_build_array(pg_temp.rec(12, 'D1', 2, 2, '4'))), 'ok', 'record_shots: 番号4を受け付ける');
select is(pg_temp.record_code(jsonb_build_array(pg_temp.rec(13, 'D1', 3, 1, v.value))), 'PT422', 'record_shots: ' || v.name || 'の番号はPT422で拒否する')
from (values
  (1, '欠落', null::jsonb), (2, 'null', 'null'), (3, '0', '0'), (4, '-1', '-1'), (5, '2.5', '2.5'),
  (6, '文字列', '"1"'), (7, '真偽値', 'true'), (8, '配列', '[1]'), (9, 'object', '{"n":1}')
) as v (ord, name, value)
order by v.ord;

-- ============================================================
-- set_round_owner_numberの引数
-- ============================================================

-- EはR(所有者A、B、E)の番号を持たない所有者である。
select is(array[pg_temp.set_number('R', 'E', '''3'''), pg_temp.owners('R')], array['ok', 'A:1 B:2 E:3'], '番号の変更: 空きの番号3を結び付ける');
select is(array[pg_temp.set_number('R', 'E', 'null'), pg_temp.owners('R')], array['ok', 'A:1 B:2 E:-'], '番号の変更: SQLのnullは番号を外す');
select is(array[pg_temp.set_number('R', 'E', '''4'''), pg_temp.owners('R')], array['ok', 'A:1 B:2 E:4'], '番号の変更: 番号4を結び付ける');
select is(array[pg_temp.set_number('R', 'E', '''null'''), pg_temp.owners('R')], array['ok', 'A:1 B:2 E:-'], '番号の変更: JSONのnullは番号を外す');

insert into sh_state values ('before_invalid', pg_temp.owner_state());
select is(pg_temp.set_number('R', 'E', v.value), 'PT422', '番号の変更: ' || v.name || 'はPT422で拒否する')
from (values
  (1, '番号0', '''0'''), (2, '番号5', '''5'''), (3, '番号2.5', '''2.5'''), (4, '番号2147483648', '''2147483648'''),
  (5, '文字列の番号', '''"1"'''), (6, '真偽値の番号', '''true''')
) as v (ord, name, value)
order by v.ord;
select is(
  array[
    pg_temp.code(format('select public.set_round_owner_number(null, %L, ''1'')', pg_temp.id('E'))),
    pg_temp.code(format('select public.set_round_owner_number(%L, null, ''1'')', pg_temp.id('R')))
  ],
  array['PT422', 'PT422'],
  '番号の変更: ラウンドか利用者がnullならPT422で拒否する'
);
select is(pg_temp.owner_state(), (select v from sh_state where n = 'before_invalid'), '番号の変更: 拒否した指定は、所有者と履歴を変えない');

-- ============================================================
-- 判定の順
-- ============================================================

select pg_temp.act('N');
select is(pg_temp.set_number('R', 'E', '''5'''), 'PT422', '判定の順: 非所有者の不正な番号は、権限より先にPT422になる');
select is(pg_temp.set_number('RZ', 'E', '''1'''), 'MISSING', '判定の順: 非所有者でも、無いラウンドはMISSINGになる');
select is(pg_temp.set_number('RX', 'A', '''1'''), 'PT403', '判定の順: 非所有者の削除済みのラウンドは、権限の拒否になる');
select pg_temp.act('A');
select is(pg_temp.set_number('RX', 'N', '''1'''), 'DISABLED', '判定の順: 所有者の削除済みのラウンドは、対象が所有者でなくてもDISABLEDになる');

-- ============================================================
-- 割り当て、置き換え、外す、変化なし
-- ============================================================

-- R: A:1 B:2 E:-。矢の番号1と4の記録がある。ここまでの履歴の後に増えた行だけを比べる。
reset role;
delete from public.round_owner_events where round_id = pg_temp.id('R');
insert into sh_state values ('score', pg_temp.score_state());
set local role authenticated;
select pg_temp.act('A');

select is(
  array[pg_temp.set_number('R', 'E', '''3'''), pg_temp.owners('R'), pg_temp.history('R')],
  array['ok', 'A:1 B:2 E:3', 'NUMBER_CHANGED/E/3/A'],
  '番号を持たない所有者への割り当ては、対象の変更を1件記録する'
);

reset role;
delete from public.round_owner_events where round_id = pg_temp.id('R');
set local role authenticated;
select is(
  array[pg_temp.set_number('R', 'E', '''2'''), pg_temp.owners('R'), pg_temp.history('R')],
  array['ok', 'A:1 B:- E:2', 'NUMBER_CHANGED/B/-/A NUMBER_CHANGED/E/2/A'],
  '別の番号を持つ所有者へ他の所有者の番号を指定すると、前の所有者は番号が無くなり、2件記録する'
);

reset role;
delete from public.round_owner_events where round_id = pg_temp.id('R');
set local role authenticated;
select is(
  array[pg_temp.set_number('R', 'B', '''1'''), pg_temp.owners('R'), pg_temp.history('R')],
  array['ok', 'A:- B:1 E:2', 'NUMBER_CHANGED/A/-/A NUMBER_CHANGED/B/1/A'],
  '番号を持たない所有者へ他の所有者の番号を指定すると、前の所有者は番号が無くなり、2件記録する'
);

reset role;
delete from public.round_owner_events where round_id = pg_temp.id('R');
set local role authenticated;
select is(
  array[pg_temp.set_number('R', 'E', 'null'), pg_temp.owners('R'), pg_temp.history('R')],
  array['ok', 'A:- B:1 E:-', 'NUMBER_CHANGED/E/-/A'],
  '番号を外すと、所有者は残って番号が無くなり、1件記録する'
);

insert into sh_state values ('noop', pg_temp.owner_state());
select is(pg_temp.set_number('R', 'E', 'null'), 'ok', '番号の無い所有者の番号を外すと、適用になる');
select is(pg_temp.owner_state(), (select v from sh_state where n = 'noop'), '変化の無い指定は、所有者の行も履歴も変えない');

select is(
  pg_temp.score_state(),
  (select v from sh_state where n = 'score'),
  '番号の割り当て、置き換え、外すは、矢、矢の履歴、ラウンドのrevision、ラウンドの履歴を書き換えない'
);

reset role;
select * from finish();

rollback;
