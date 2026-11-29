-- 射手の持ち方と、射手を指す書き込みを確認する。
--   - 番号に結び付けられるのはそのラウンドの所有者だけで、矢と矢の履歴は同じラウンドの射手と距離を参照する
--   - record_shots・clear_shotsは指定した射手を保存し、番号の形の拒否は認可と存在の確認より先である
--   - add_round_shooterは無い番号だけを足し、射手の変更履歴に記録する
--   - assign_round_shooter・unassign_round_shooterは、効いた操作だけを射手の変更履歴に記録し、番号の版を進める
--   - ラウンドから外れた所有者の番号は、紐づけだけが外れて射手の変更履歴に記録される。番号が結び付いたままの所有者の行は削除できない
-- 利用者ごとの可否、引数の拒否と再送はrpc_matrix.sql、同じマスの上書き・生き返り・構成の範囲はshot_identity.sql、所有者の不変条件はround_roles.sqlで固定している。

begin;

select plan(68);

create temp table sh_id (alias text primary key, id uuid not null default gen_random_uuid());
insert into sh_id (alias, id) values
  ('A',  'a5000000-0000-0000-0000-000000000001'),
  ('B',  'a5000000-0000-0000-0000-000000000002'),
  ('E',  'a5000000-0000-0000-0000-000000000003'),
  ('N',  'a5000000-0000-0000-0000-000000000004'),
  ('C',  'a5000000-0000-0000-0000-000000000005'),
  ('P',  'a5000000-0000-0000-0000-000000000006'),
  ('R',  'a5000000-0000-0000-0000-000000000101'),
  ('R2', 'a5000000-0000-0000-0000-000000000102'),
  ('RX', 'a5000000-0000-0000-0000-000000000103'),
  ('RY', 'a5000000-0000-0000-0000-000000000104'),
  ('RC', 'a5000000-0000-0000-0000-000000000105'),
  ('RA', 'a5000000-0000-0000-0000-000000000106'),
  ('RB', 'a5000000-0000-0000-0000-000000000107'),
  ('RP', 'a5000000-0000-0000-0000-000000000108'),
  ('RZ', 'a5000000-0000-0000-0000-0000000001ff'),
  ('D1', 'a5000000-0000-0000-0000-000000000201'),
  ('D2', 'a5000000-0000-0000-0000-000000000202'),
  ('D3', 'a5000000-0000-0000-0000-000000000203'),
  ('DX', 'a5000000-0000-0000-0000-000000000204'),
  ('DY', 'a5000000-0000-0000-0000-000000000205'),
  ('DP', 'a5000000-0000-0000-0000-000000000206'),
  ('DK', 'a5000000-0000-0000-0000-000000000208'),
  ('DZ', 'a5000000-0000-0000-0000-0000000002ff');

grant select on sh_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from sh_id where alias = p_alias $$;

create function pg_temp.ev(p_n int) returns uuid
language sql immutable
as $$ select ('a5000000-0000-0000-0000-0000000e' || lpad(p_n::text, 4, '0'))::uuid $$;

create function pg_temp.face() returns uuid
language sql stable
as $$ select id from public.target_faces order by id limit 1 $$;

-- 記録の要素。射手番号はJSONの値をそのまま入れ、SQLのNULLはキーを省く。
create function pg_temp.rec(p_event int, p_distance text, p_end int, p_number int, p_shooter jsonb, p_score int default 9) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'shot_event_id', pg_temp.ev(p_event), 'distance_id', pg_temp.id(p_distance),
    'end_number', p_end, 'shot_number', p_number, 'score_str', p_score::text, 'score_int', p_score
  ) || case when p_shooter is null then '{}'::jsonb else jsonb_build_object('shooter_number', p_shooter) end
$$;

create function pg_temp.clr(p_event int, p_distance text, p_end int, p_number int) returns jsonb
language sql stable
as $$ select jsonb_build_object('shot_event_id', pg_temp.ev(p_event), 'distance_id', pg_temp.id(p_distance), 'end_number', p_end, 'shot_number', p_number) $$;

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

create function pg_temp.record_code(p_shots jsonb) returns text
language sql
as $$ select pg_temp.code(format('select public.record_shots(%L::jsonb)', p_shots)) $$;

create function pg_temp.add_code(p_round text, p_number text) returns text
language sql
as $$ select pg_temp.code(format('select public.add_round_shooter(%L, %L, %s)', gen_random_uuid(), pg_temp.id(p_round), p_number)) $$;

create function pg_temp.assign_code(p_event int, p_round text, p_number text, p_user text) returns text
language sql
as $$ select pg_temp.code(format('select public.assign_round_shooter(%L, %L, %s, %L)', pg_temp.ev(p_event), pg_temp.id(p_round), p_number, pg_temp.id(p_user))) $$;

-- 以降の操作の利用者を切り替える。
create function pg_temp.act(p_user text) returns void
language sql
as $$ select set_config('request.jwt.claim.sub', pg_temp.id(p_user)::text, true) $$;

-- 全ての所有者の行・射手の行・矢・矢の履歴・射手の変更履歴・ラウンドの履歴の指紋。拒否で何も増減しないことを比べる。
create function pg_temp.state() returns text
language sql security definer
as $$
  select md5(
    coalesce((select string_agg(to_jsonb(u)::text, ',' order by u.round_id, u.user_id) from public.round_owners u), '')
    || '|' || coalesce((select string_agg(to_jsonb(t)::text, ',' order by t.round_id, t.shooter_number) from public.round_shooters t), '')
    || '|' || coalesce((select string_agg(to_jsonb(s)::text, ',' order by s.distance_id, s.end_number, s.shot_number) from public.shots s), '')
    || '|' || coalesce((select string_agg(to_jsonb(e)::text, ',' order by e.event_id) from public.shot_events e), '')
    || '|' || coalesce((select string_agg(to_jsonb(v)::text, ',' order by v.event_id) from public.round_events v), '')
    || '|' || coalesce((select string_agg(to_jsonb(h)::text, ',' order by h.event_id) from public.round_shooter_events h), '')
    || '|' || coalesce((select string_agg(r.id || ':' || r.revision, ',' order by r.id) from public.rounds r), '')
  )
$$;

create temp table sh_state (n text primary key, v text not null);
grant select, insert on sh_state to authenticated;

-- ラウンドの射手の行を 番号:利用者 で番号順に表す。
-- 同じ文の中で先に呼んだ操作の結果を読むため、以下の読み取りはvolatile(既定)にする。
create function pg_temp.shooters(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(t.shooter_number || ':' || coalesce(i.alias, '-'), ' ' order by t.shooter_number), '')
  from public.round_shooters t
  left join sh_id i on i.id = t.user_id
  where t.round_id = pg_temp.id(p_round)
$$;

-- ラウンドの所有者を別名の順に表す。
create function pg_temp.owners(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(i.alias, ' ' order by i.alias), '')
  from public.round_owners u join sh_id i on i.id = u.user_id
  where u.round_id = pg_temp.id(p_round)
$$;

-- ラウンドと所有者と射手の行を作る。射手は '番号:利用者' で、利用者に紐づかない射手は '番号:-' で指定する。
create function pg_temp.mk(p_round text, p_owners text[], p_shooters text[]) returns void
language plpgsql
as $$
begin
  insert into sh_id (alias) values (p_round) on conflict do nothing;
  insert into public.rounds (id, name, date, format, bow_type)
  values (pg_temp.id(p_round), p_round, '2026-10-01', 'outdoor', 'recurve');
  insert into public.round_owners (round_id, user_id) select pg_temp.id(p_round), pg_temp.id(o) from unnest(p_owners) as o;
  insert into public.round_shooters (round_id, shooter_number, user_id)
  select pg_temp.id(p_round), split_part(v, ':', 1)::int, pg_temp.id(nullif(split_part(v, ':', 2), '-'))
  from unnest(p_shooters) as v;
end;
$$;

-- ラウンドの射手の変更履歴を 種別/番号/利用者/操作のID/操作者@版 で番号と版の順に表す。操作のIDはpg_temp.evの番号で、ほかのIDは?にする。
create function pg_temp.history_rows(p_round text) returns text
language sql security definer
as $$
  select coalesce(string_agg(format('%s/s%s/%s/e%s/by %s@%s', h.type, h.shooter_number, coalesce(u.alias, '-'),
    case when h.event_id::text like 'a5000000-0000-0000-0000-0000000e%' then right(h.event_id::text, 4)::int::text else '?' end,
    a.alias, h.revision), ' ' order by h.shooter_number, h.revision), '')
  from public.round_shooter_events h
  left join sh_id u on u.id = h.user_id
  left join sh_id a on a.id = h.author_id
  where h.round_id = pg_temp.id(p_round)
$$;

-- マスの矢を ラウンド/射手番号/生死 で表す。
create function pg_temp.shot(p_distance text, p_end int, p_number int) returns text
language sql stable
as $$
  select coalesce((
    select i.alias || '/s' || s.shooter_number || case when s.disabled_at is null then '/live' else '/cleared' end
    from public.shots s join sh_id i on i.id = s.round_id
    where s.distance_id = pg_temp.id(p_distance) and s.end_number = p_end and s.shot_number = p_number
  ), 'absent')
$$;

-- マスの履歴を 種別/ラウンド/射手番号/操作者 でrevision順に並べる。
create function pg_temp.events(p_distance text, p_end int, p_number int) returns text
language sql stable
as $$
  select coalesce(string_agg(e.type || '/' || r.alias || '/s' || e.shooter_number || '/' || a.alias, ' ' order by e.revision), '')
  from public.shot_events e
  join sh_id r on r.id = e.round_id
  join sh_id a on a.id = e.author_id
  where e.distance_id = pg_temp.id(p_distance) and e.end_number = p_end and e.shot_number = p_number
$$;

insert into auth.users (id) select id from sh_id where alias in ('A', 'B', 'E', 'N', 'C', 'P');

-- R: 所有者A・B・E。射手1=A、射手2=紐づかない、射手3=B。Eは番号を持たない。
-- R2: 所有者N。射手1=N、射手2と射手9は紐づかない。RX: 削除済みのラウンド。RY: 削除済みの距離を持つラウンド。
-- RC: 制約と更新の確認用。RA・RB: 追加の確認用。RP: 物理削除の確認用。
select pg_temp.mk('R', array['A', 'B', 'E'], array['1:A', '2:-', '3:B']);
select pg_temp.mk('R2', array['N'], array['1:N', '2:-', '9:-']);
select pg_temp.mk('RX', array['A'], array['1:A', '2:-']);
select pg_temp.mk('RY', array['A'], array['1:A']);
select pg_temp.mk('RC', array['N', 'E'], array['1:N']);
select pg_temp.mk('RA', array['A'], array['1:A']);
select pg_temp.mk('RB', array['A'], array['1:A']);
select pg_temp.mk('RP', array['A'], array['1:A', '2:-']);
update public.rounds set disabled_at = now() where id = pg_temp.id('RX');

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, disabled_at)
select pg_temp.id(v.d), pg_temp.id(v.round), v.k, 70, 12, 3, pg_temp.face(), case when v.d = 'DY' then now() end
from (values
  ('D1', 'R', 'a'), ('D2', 'R', 'b'), ('D3', 'R2', 'a'), ('DX', 'RX', 'a'), ('DY', 'RY', 'a'),
  ('DP', 'RP', 'a'), ('DK', 'RA', 'a')
) as v (d, round, k);

set constraints all immediate;
set constraints all deferred;

-- ============================================================
-- 所有者と射手の行
-- ============================================================

insert into sh_state select 'rows', pg_temp.state();

create function pg_temp.insert_shooter(p_round text, p_number int, p_user text) returns text
language sql
as $$ select pg_temp.code(format('insert into public.round_shooters (round_id, shooter_number, user_id) values (%L, %L, %L)', pg_temp.id(p_round), p_number, pg_temp.id(p_user))) $$;

select is(
  array[pg_temp.insert_shooter('RC', 0, null), pg_temp.insert_shooter('RC', -1, null), pg_temp.insert_shooter('RC', 1, null)],
  array['23514', '23514', '23505'],
  '番号は1以上で、同じラウンドの番号は1行だけである'
);
select is(pg_temp.state(), (select v from sh_state where n = 'rows'), '拒否された射手の行の挿入で、行は増えない');
select is(pg_temp.insert_shooter('RB', 2, null), 'ok', '別のラウンドでは同じ番号を使える');

-- 順に、所有者でない利用者、別のラウンドだけの所有者。
insert into sh_state select 'not-owner', pg_temp.state();
select is(
  array[pg_temp.insert_shooter('RC', 5, 'C'), pg_temp.insert_shooter('RC', 5, 'B')],
  array['23503', '23503'],
  '番号に結び付けられるのは、そのラウンドの所有者だけである'
);
select is(pg_temp.state(), (select v from sh_state where n = 'not-owner'), '所有者でない利用者の結び付けの拒否で、行は増えない');

select is(
  array[
    pg_temp.insert_shooter('RC', 2, 'N'),
    pg_temp.insert_shooter('RC', 2, null), pg_temp.insert_shooter('RC', 3, null)
  ],
  array['23505', 'ok', 'ok'],
  '1人が結び付く番号はラウンドごとに1つで、紐づかない射手は複数置ける'
);

-- 番号の2は矢が参照せず、移し先のRYに同じ番号が無いため、番号の固定の規則だけが拒否の理由になる。
insert into sh_state select 'fixed', pg_temp.state();
select is(
  array[
    pg_temp.code($$update public.round_shooters set shooter_number = 8 where round_id = pg_temp.id('RC') and shooter_number = 2$$),
    pg_temp.code($$update public.round_shooters set round_id = pg_temp.id('RY') where round_id = pg_temp.id('RC') and shooter_number = 2$$)
  ],
  array['23514', '23514'],
  '一度付いた射手の番号と射手の行のラウンドは変えられない'
);
select is(pg_temp.state(), (select v from sh_state where n = 'fixed'), '拒否された番号とラウンドの変更で、行は変わらない');
-- 射手4は矢と矢の履歴、射手5は射手の変更履歴だけが参照する、紐づかない射手である。
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
values (pg_temp.id('DZ'), pg_temp.id('RC'), 'a', 70, 12, 3, pg_temp.face());
insert into public.round_shooters (round_id, shooter_number) values (pg_temp.id('RC'), 4), (pg_temp.id('RC'), 5);
insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
values (pg_temp.id('RC'), pg_temp.id('DZ'), 1, 1, 4, '9', 9);
insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision, shooter_number)
values (pg_temp.ev(900), pg_temp.id('RC'), pg_temp.id('DZ'), 1, 1, 'CLEARED', pg_temp.id('N'), 1, 4);
insert into public.round_shooter_events (event_id, round_id, shooter_number, type, user_id, author_id, revision)
values (pg_temp.ev(901), pg_temp.id('RC'), 5, 'CREATED', null, pg_temp.id('N'), 1);
set constraints all immediate;
set constraints all deferred;

-- ============================================================
-- 矢と矢の履歴の参照
-- ============================================================

create function pg_temp.insert_shot(p_round text, p_distance text, p_number int) returns text
language sql
as $$
  select pg_temp.code(format(
    'insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values (%L, %L, 12, 3, %L, ''9'', 9)',
    pg_temp.id(p_round), pg_temp.id(p_distance), p_number
  ))
$$;

create function pg_temp.insert_event(p_round text, p_distance text, p_number int) returns text
language sql
as $$
  select pg_temp.code(format(
    'insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision, shooter_number) values (gen_random_uuid(), %L, %L, 12, 3, ''CLEARED'', %L, 1, %L)',
    pg_temp.id(p_round), pg_temp.id(p_distance), pg_temp.id('A'), p_number
  ))
$$;

insert into sh_state select 'fk', pg_temp.state();

-- 順に、無い番号、他のラウンドだけにある番号、round_idと距離のラウンドの不一致。
select is(
  array[pg_temp.insert_shot('R', 'D1', 8), pg_temp.insert_shot('R', 'D1', 9), pg_temp.insert_shot('R2', 'D1', 1)],
  array['23503', '23503', '23503'],
  '矢は、同じラウンドの射手と距離だけを参照できる'
);
select is(
  array[pg_temp.insert_event('R', 'D1', 8), pg_temp.insert_event('R', 'D1', 9), pg_temp.insert_event('R2', 'D1', 1)],
  array['23503', '23503', '23503'],
  '矢の履歴は、同じラウンドの射手と距離だけを参照できる'
);
select is(
  array[pg_temp.insert_shot(null, 'D1', 1), pg_temp.insert_shot('R', 'D1', null), pg_temp.insert_event(null, 'D1', 1), pg_temp.insert_event('R', 'D1', null)],
  array['23502', '23502', '23502', '23502'],
  '矢と矢の履歴は、ラウンドと射手番号の無い行を持てない'
);
select is(pg_temp.state(), (select v from sh_state where n = 'fk'), '拒否された矢と履歴の挿入で、行は増えない');

select is(
  array[
    pg_temp.code($$delete from public.round_shooters where round_id = pg_temp.id('RC') and shooter_number = 4$$),
    pg_temp.code($$delete from public.round_shooters where round_id = pg_temp.id('RC') and shooter_number = 5$$)
  ],
  array['23503', '23503'],
  '矢と矢の履歴、または射手の変更履歴が参照する射手の行は削除できない'
);

-- NはRCの射手1に結び付き、ほかの所有者Eがいる。
insert into sh_state select 'linked-owner', pg_temp.state();
select is(
  array[
    pg_temp.code($$delete from public.round_owners where round_id = pg_temp.id('RC') and user_id = pg_temp.id('N')$$),
    (pg_temp.state() = (select v from sh_state where n = 'linked-owner'))::text
  ],
  array['23503', 'true'],
  '番号が結び付いたままの所有者の行は削除できず、所有者と射手の行は変わらない'
);

-- Pは所有者の行だけを持ち、操作の履歴を持たない。
insert into public.round_owners (round_id, user_id) values (pg_temp.id('RC'), pg_temp.id('P'));
select is(
  array[
    pg_temp.code($$delete from auth.users where id = pg_temp.id('P')$$),
    (select count(*)::text from public.round_owners where user_id = pg_temp.id('P'))
  ],
  array['23503', '1'],
  '所有者の行が残る利用者の削除は拒否され、所有者の行は連鎖で消えない'
);

-- ============================================================
-- record_shots・clear_shotsの射手
-- ============================================================

create function pg_temp.all_shooters() returns text
language sql stable
as $$ select md5(string_agg(to_jsonb(t)::text, ',' order by t.round_id, t.shooter_number)) from public.round_shooters t $$;
insert into sh_state select 'shooters', pg_temp.all_shooters();

set local role authenticated;
select pg_temp.act('B');

-- 所有者B(射手3)が、自分、別の所有者、紐づかない射手の番号で記録する。
select public.record_shots(jsonb_build_array(
  pg_temp.rec(1, 'D1', 1, 1, '3'), pg_temp.rec(2, 'D1', 1, 2, '1'), pg_temp.rec(3, 'D1', 1, 3, '2')
));
select is(
  array[pg_temp.shot('D1', 1, 1), pg_temp.shot('D1', 1, 2), pg_temp.shot('D1', 1, 3)],
  array['R/s3/live', 'R/s1/live', 'R/s2/live'],
  '所有者の記録は、指定した射手の矢を距離のラウンドで保存する'
);
select is(
  array[pg_temp.events('D1', 1, 1), pg_temp.events('D1', 1, 2), pg_temp.events('D1', 1, 3)],
  array['RECORDED/R/s3/B', 'RECORDED/R/s1/B', 'RECORDED/R/s2/B'],
  '所有者の記録は、指定した射手の履歴を距離のラウンドで保存する'
);

select pg_temp.act('E');
select public.record_shots(jsonb_build_array(pg_temp.rec(5, 'D1', 3, 1, '1')));
select public.record_shots(jsonb_build_array(pg_temp.rec(6, 'D1', 3, 1, '2')));
select public.record_shots(jsonb_build_array(pg_temp.rec(7, 'D1', 3, 1, '1')));
select is(
  pg_temp.shot('D1', 3, 1) || ' ' || pg_temp.events('D1', 3, 1),
  'R/s1/live RECORDED/R/s1/E RECORDED/R/s2/E RECORDED/R/s1/E',
  '付け替えた射手を元へ戻しても、履歴は各記録の射手を保つ'
);

select pg_temp.act('N');
select public.record_shots(jsonb_build_array(pg_temp.rec(8, 'D3', 1, 1, '2')));
select pg_temp.act('A');
reset role;
select is(
  array[pg_temp.shot('D3', 1, 1), pg_temp.shot('D1', 1, 3)],
  array['R2/s2/live', 'R/s2/live'],
  '同じ番号は、ラウンドごとの射手を指す'
);
select is(
  pg_temp.all_shooters(),
  (select v from sh_state where n = 'shooters'),
  '記録は射手の行を増やさず変えない'
);

set local role authenticated;

-- 射手2(紐づかない)の矢をクリアする。
select public.clear_shots(jsonb_build_array(pg_temp.clr(9, 'D1', 1, 3)));
select is(
  pg_temp.shot('D1', 1, 3) || ' ' || pg_temp.events('D1', 1, 3),
  'R/s2/cleared RECORDED/R/s2/B CLEARED/R/s2/A',
  'クリアは射手を変えず、取り消しの履歴に同じ番号を残す'
);

insert into sh_state select 'missing', pg_temp.state();
select is(
  public.clear_shots(jsonb_build_array(pg_temp.clr(10, 'D1', 4, 1))) -> 0 ->> 'reason',
  'MISSING',
  '記録の無いマスのクリアはMISSINGになる'
);
select is(pg_temp.state(), (select v from sh_state where n = 'missing'), '記録の無いマスのクリアは、射手も履歴も作らない');

insert into sh_state select 'resend', pg_temp.state();
select is(
  public.record_shots(jsonb_build_array(pg_temp.rec(1, 'D1', 1, 1, '2', 7))) -> 0,
  '{"revision":1,"applied":true,"applied_fields":["score","shooter_number"],"rejected_fields":[],"reason":null}'::jsonb,
  '同じevent_idの再送は、番号が違っても記録した結果を返す'
);
select is(pg_temp.state(), (select v from sh_state where n = 'resend'), '同じevent_idの再送は、矢と履歴の射手を変えない');

select is(
  array[
    public.record_shots(jsonb_build_array(pg_temp.rec(11, 'DX', 1, 1, '8'))) -> 0 ->> 'reason',
    public.record_shots(jsonb_build_array(pg_temp.rec(12, 'DY', 1, 1, '8'))) -> 0 ->> 'reason'
  ],
  array['DISABLED', 'DISABLED'],
  '削除済みのラウンドと距離への記録は、射手の検査より先にDISABLEDになる'
);

-- 順に、無い番号、他のラウンドだけにある番号、構成の範囲外のマスと無い番号の組合せ。
insert into sh_state select 'forbidden', pg_temp.state();
select is(
  array[
    pg_temp.record_code(jsonb_build_array(pg_temp.rec(13, 'D1', 5, 1, '8'))),
    pg_temp.record_code(jsonb_build_array(pg_temp.rec(14, 'D1', 5, 1, '9'))),
    pg_temp.record_code(jsonb_build_array(pg_temp.rec(15, 'D1', 13, 1, '8')))
  ],
  array['PT403', 'PT403', 'PT403'],
  'ラウンドに無い番号は、構成の範囲外のマスでもUNFITより先にPT403で拒否する'
);
select is(
  pg_temp.record_code(jsonb_build_array(pg_temp.rec(16, 'D1', 5, 1, '1'), pg_temp.rec(17, 'D1', 5, 2, '8'))),
  'PT403',
  '無い番号の要素を含む要求は拒否される'
);
select is(pg_temp.state(), (select v from sh_state where n = 'forbidden'), '無い番号の拒否は、有効な要素を含めて何も保存せず、射手も増やさない');

-- ============================================================
-- 射手の番号の検査
-- ============================================================

reset role;
select pg_temp.mk('RG', array['A', 'E'], array['1:A']);
insert into public.round_shooters (round_id, shooter_number) values (pg_temp.id('RA'), 2147483647);
set local role authenticated;
select pg_temp.act('A');

select is(
  array[pg_temp.add_code('RA', $$'2.0'::jsonb$$), pg_temp.add_code('RB', $$'2e0'::jsonb$$), pg_temp.add_code('RB', $$'1'::jsonb$$), pg_temp.add_code('RB', $$'2'::jsonb$$), pg_temp.add_code('RB', $$'2147483647'::jsonb$$)],
  array['ok', 'ok', 'ok', 'ok', 'ok'],
  'add_round_shooterは、整数として1〜2147483647のJSON数値を受理する'
);
select is(
  array[pg_temp.shooters('RA'), pg_temp.shooters('RB')],
  array['1:A 2:- 2147483647:-', '1:A 2:- 2147483647:-'],
  '受理した番号は整数で保存される'
);

select is(
  pg_temp.record_code(jsonb_build_array(
    pg_temp.rec(20, 'DK', 1, 1, '1'), pg_temp.rec(21, 'DK', 1, 2, '2'), pg_temp.rec(22, 'DK', 1, 3, '2147483647'),
    pg_temp.rec(23, 'DK', 2, 1, '2.0'), pg_temp.rec(24, 'DK', 2, 2, '2e0')
  )),
  'ok',
  'record_shotsは、整数として1〜2147483647のJSON数値を受理する'
);
select results_eq(
  $$select shooter_number from public.shots where distance_id = pg_temp.id('DK') order by end_number, shot_number$$,
  $$values (1), (2), (2147483647), (2), (2)$$,
  '記録は整数の番号で保存される'
);

-- 番号を持たないEを、受理する値の番号へ割り当て、次の値の前に外す。
create function pg_temp.assign_then_read(p_event int, p_number text) returns text
language plpgsql
as $$
declare
  v_read text;
begin
  perform public.assign_round_shooter(pg_temp.ev(p_event), pg_temp.id('RG'), p_number::jsonb, pg_temp.id('E'));
  select shooter_number::text into v_read from public.round_shooters where round_id = pg_temp.id('RG') and user_id = pg_temp.id('E');
  perform public.unassign_round_shooter(pg_temp.ev(p_event + 1), pg_temp.id('RG'), pg_temp.id('E'));
  return v_read;
exception when others then
  return sqlstate;
end;
$$;
select is(
  array[
    pg_temp.assign_then_read(600, '1'), pg_temp.assign_then_read(602, '2'), pg_temp.assign_then_read(604, '2147483647'),
    pg_temp.assign_then_read(606, '2.0'), pg_temp.assign_then_read(608, '2e0')
  ],
  array['1', '2', '2147483647', '2', '2'],
  'assign_round_shooterは、整数として1〜2147483647のJSON数値を受理し、整数の番号に結び付ける'
);

-- 拒否するJSONの値。add_round_shooter・record_shots・assign_round_shooterに同じ表を適用する。
create temp table sh_bad (n int primary key, label text not null, value text not null);
insert into sh_bad (n, label, value) values
  (1, 'json null', 'null'), (2, 'string 2', '"2"'), (3, 'string abc', '"abc"'), (4, 'boolean', 'true'), (5, 'array', '[2]'),
  (6, 'object', '{"n":2}'), (7, 'zero', '0'), (8, 'negative', '-1'), (9, 'fraction', '1.5'),
  (10, 'over integer', '2147483648'), (11, 'over bigint', '99999999999999999999');
grant select on sh_bad to authenticated;

insert into sh_state select 'invalid-number', pg_temp.state();

select results_eq(
  $$select label || '=' || pg_temp.add_code('R', format('%L::jsonb', value)) from sh_bad order by n$$,
  $$select label || '=PT422' from sh_bad order by n$$,
  'add_round_shooterは、整数の1〜2147483647でない値をPT422で拒否する'
);
select is(
  array[
    pg_temp.code(format('select public.add_round_shooter(%L, %L)', pg_temp.ev(760), pg_temp.id('R'))),
    pg_temp.add_code('R', 'null')
  ],
  array['PT422', 'PT422'],
  'add_round_shooterは、番号の引数の省略とSQLのNULLをPT422で拒否する'
);
select results_eq(
  $$select label || '=' || pg_temp.record_code(jsonb_build_array(pg_temp.rec(100 + n, 'D1', 6, 1, value::jsonb))) from sh_bad order by n$$,
  $$select label || '=PT422' from sh_bad order by n$$,
  'record_shotsは、整数の1〜2147483647でない値をPT422で拒否する'
);
select is(
  pg_temp.record_code(jsonb_build_array(pg_temp.rec(130, 'D1', 6, 1, null))),
  'PT422',
  'record_shotsは、番号のキーの省略をPT422で拒否する'
);
select is(
  pg_temp.record_code(jsonb_build_array(pg_temp.rec(131, 'D1', 6, 1, '1'), pg_temp.rec(132, 'D1', 6, 2, '0'))),
  'PT422',
  '不正な番号の要素を含む要求は拒否される'
);

select results_eq(
  $$select label || '=' || pg_temp.assign_code(700 + n, 'R', format('%L::jsonb', value), 'E') from sh_bad order by n$$,
  $$select label || '=PT422' from sh_bad order by n$$,
  'assign_round_shooterは、整数の1〜2147483647でない値をPT422で拒否する'
);
select is(
  array[
    pg_temp.code(format('select public.assign_round_shooter(%L, %L, p_user_id => %L)', pg_temp.ev(750), pg_temp.id('R'), pg_temp.id('E'))),
    pg_temp.assign_code(751, 'R', 'null', 'E')
  ],
  array['PT422', 'PT422'],
  'assign_round_shooterは、番号の引数の省略とSQLのNULLをPT422で拒否する'
);

-- Nは、ラウンドRの所有者でない。
select pg_temp.act('N');
select is(
  array[
    pg_temp.record_code(jsonb_build_array(pg_temp.rec(133, 'D1', 6, 1, '0'))),
    pg_temp.record_code(jsonb_build_array(pg_temp.rec(134, 'DZ', 1, 1, '0') || jsonb_build_object('distance_id', gen_random_uuid()))),
    pg_temp.add_code('R', $$'0'::jsonb$$),
    pg_temp.add_code('RZ', $$'0'::jsonb$$),
    pg_temp.assign_code(752, 'R', $$'0'::jsonb$$, 'N'),
    pg_temp.assign_code(753, 'RZ', $$'0'::jsonb$$, 'N')
  ],
  array['PT422', 'PT422', 'PT422', 'PT422', 'PT422', 'PT422'],
  '番号の形の拒否は、認可と存在の確認より先である'
);
select is(pg_temp.state(), (select v from sh_state where n = 'invalid-number'), '不正な番号の拒否は、何も保存しない');

-- ============================================================
-- add_round_shooter
-- ============================================================

select pg_temp.act('A');

-- RYは射手1だけのラウンドである。
select is(
  public.add_round_shooter(pg_temp.ev(800), pg_temp.id('RY'), '7'),
  '{"revision":null,"applied":true,"reason":null}'::jsonb,
  '無い番号の追加は、成功の応答を返す'
);
select is(
  array[
    pg_temp.shooters('RY'),
    (select revision::text from public.round_shooters where round_id = pg_temp.id('RY') and shooter_number = 7),
    pg_temp.history_rows('RY')
  ],
  array['1:A 7:-', '1', 'CREATED/s7/-/e800/by A@1'],
  '利用者の無い射手が指定の番号で版1の1行だけ増え、欠番は補わず、射手の変更履歴にCREATEDが1行増える'
);

-- 行の位置(ctid)は更新のたびに変わるため、書き換えが無いことを比べられる。
insert into sh_state
select 'existing', string_agg(ctid::text || to_jsonb(u)::text, ',' order by u.shooter_number)
from public.round_shooters u where u.round_id = pg_temp.id('R') and u.shooter_number in (1, 2);
insert into sh_state select 'existing-history', pg_temp.history_rows('R');
select is(
  array[public.add_round_shooter(pg_temp.ev(801), pg_temp.id('R'), '1'), public.add_round_shooter(pg_temp.ev(802), pg_temp.id('R'), '2')],
  array['{"revision":null,"applied":true,"reason":null}'::jsonb, '{"revision":null,"applied":true,"reason":null}'::jsonb],
  '利用者に紐づく番号と紐づかない射手の番号の追加は、成功の応答を返す'
);
select is(
  (select string_agg(ctid::text || to_jsonb(u)::text, ',' order by u.shooter_number)
    from public.round_shooters u where u.round_id = pg_temp.id('R') and u.shooter_number in (1, 2)),
  (select v from sh_state where n = 'existing'),
  '既にある番号の追加は、利用者、版、更新時刻を変えない'
);
select is(
  pg_temp.history_rows('R'),
  (select v from sh_state where n = 'existing-history'),
  '既にある番号の追加は、射手の変更履歴を足さない'
);

select is(
  array[
    public.add_round_shooter(pg_temp.ev(803), pg_temp.id('RY'), '4') ->> 'applied',
    public.add_round_shooter(pg_temp.ev(803), pg_temp.id('RY'), '4') ->> 'applied',
    public.add_round_shooter(pg_temp.ev(804), pg_temp.id('RB'), '7') ->> 'applied'
  ],
  array['true', 'true', 'true'],
  '同じ引数の追加の再送と、別のラウンドの同じ番号の追加は成功する'
);
select is(
  array[pg_temp.shooters('RY'), pg_temp.shooters('RB'), pg_temp.history_rows('RY')],
  array['1:A 4:- 7:-', '1:A 2:- 7:- 2147483647:-', 'CREATED/s4/-/e803/by A@1 CREATED/s7/-/e800/by A@1'],
  '再送しても射手と変更履歴は1行で、別のラウンドの同じ番号は別の射手である'
);

-- RAに射手6を追加し、記録、クリア、距離の削除を行う。
select public.add_round_shooter(pg_temp.ev(805), pg_temp.id('RA'), '6');
select public.record_shots(jsonb_build_array(pg_temp.rec(30, 'DK', 3, 1, '6')));
select public.clear_shots(jsonb_build_array(pg_temp.clr(31, 'DK', 3, 1)));
select public.disable_distance(pg_temp.ev(32), pg_temp.id('DK'));
select is(
  pg_temp.shot('DK', 3, 1) || ' ' || pg_temp.shooters('RA'),
  'RA/s6/cleared 1:A 2:- 6:- 2147483647:-',
  '追加した射手は矢の記録で指定でき、矢の取り消しと距離の削除の後も残る'
);

insert into sh_state select 'not-applied', pg_temp.state();
select is(
  array[
    public.add_round_shooter(pg_temp.ev(806), pg_temp.id('RZ'), '5'),
    public.add_round_shooter(pg_temp.ev(807), pg_temp.id('RX'), '5'),
    public.add_round_shooter(pg_temp.ev(808), pg_temp.id('RX'), '2')
  ],
  array[
    '{"revision":null,"applied":false,"reason":"MISSING"}'::jsonb,
    '{"revision":null,"applied":false,"reason":"DISABLED"}'::jsonb,
    '{"revision":null,"applied":false,"reason":"DISABLED"}'::jsonb
  ],
  '無いラウンドはMISSING、削除済みのラウンドは既にある番号を含めてDISABLEDで適用しない'
);

select pg_temp.act('N');
select is(
  array[
    public.add_round_shooter(pg_temp.ev(809), pg_temp.id('RZ'), '5') ->> 'reason',
    pg_temp.add_code('RX', $$'5'::jsonb$$)
  ],
  array['MISSING', 'PT403'],
  '認可は存在の確認の後、削除の判定より先である'
);
select is(pg_temp.state(), (select v from sh_state where n = 'not-applied'), '適用しない追加と拒否した追加は、行と射手の変更履歴を変えない');

-- ============================================================
-- 割り当てと外す
-- ============================================================

reset role;

-- 割り当てか外すを指定の利用者で呼び、応答と変化を1つの文字列にする。
--   効いた操作: 'applied <種類>/s<番号>/<効いた後の利用者>/by <操作者>@<版>'。変えた番号の行の版が1進んで(行を足すときは1)その値を返し、
--     他の番号の版は変わらず、同じ版で操作のIDを持つ射手の変更履歴が1行だけ増え、利用者が番号の行と同じことを確かめる。
--   効かない操作: '<理由>'。射手(版を含む)と射手の変更履歴が変わらないことを確かめる。
-- どちらも、所有者の行、矢、矢の履歴、ラウンドのrevisionと変更履歴が変われば末尾に ' records-changed' を付ける。
create function pg_temp.op(p_actor text, p_call text, p_round text, p_event int) returns text
language plpgsql
as $$
declare
  v_result jsonb;
  v_versions jsonb;
  v_event_ids uuid[];
  v_shooters text;
  v_history text;
  v_records text;
  v_event public.round_shooter_events;
  v_out text;
begin
  v_versions := pg_temp.versions(p_round);
  select coalesce(array_agg(event_id), '{}') into v_event_ids from public.round_shooter_events;
  v_shooters := pg_temp.shooter_rows(p_round);
  v_history := pg_temp.history();
  v_records := pg_temp.records();
  perform pg_temp.act(p_actor);
  execute p_call into v_result;
  if v_result ->> 'applied' = 'true' then
    select * into v_event from public.round_shooter_events where event_id <> all (v_event_ids);
    if (select count(*) from public.round_shooter_events) = cardinality(v_event_ids) + 1
      and v_event.event_id = pg_temp.ev(p_event)
      and v_event.round_id = pg_temp.id(p_round)
      and v_event.user_id is not distinct from (select user_id from public.round_shooters t where t.round_id = v_event.round_id and t.shooter_number = v_event.shooter_number)
      and v_event.revision = coalesce((v_versions ->> v_event.shooter_number::text)::bigint, 0) + 1
      and v_result = jsonb_build_object('revision', v_event.revision, 'applied', true, 'reason', null)
      and pg_temp.versions(p_round) = v_versions || jsonb_build_object(v_event.shooter_number::text, v_event.revision)
    then
      v_out := format('applied %s/s%s/%s/by %s@%s', v_event.type, v_event.shooter_number,
        coalesce((select alias from sh_id where id = v_event.user_id), '-'), (select alias from sh_id where id = v_event.author_id), v_event.revision);
    else
      v_out := 'unexpected-applied ' || v_result::text;
    end if;
  else
    v_out := case
      when v_result = jsonb_build_object('revision', null, 'applied', false, 'reason', v_result ->> 'reason') then v_result ->> 'reason'
      else 'unexpected ' || v_result::text
    end;
    if pg_temp.shooter_rows(p_round) is distinct from v_shooters or pg_temp.history() <> v_history then
      v_out := v_out || ' changed';
    end if;
  end if;
  return v_out || case when pg_temp.records() <> v_records then ' records-changed' else '' end;
exception when others then
  return sqlstate;
end;
$$;

create function pg_temp.shooter_rows(p_round text) returns text
language sql stable
as $$ select string_agg(to_jsonb(t)::text, ',' order by t.shooter_number) from public.round_shooters t where t.round_id = pg_temp.id(p_round) $$;

-- ラウンドの番号ごとの版。
create function pg_temp.versions(p_round text) returns jsonb
language sql stable
as $$ select coalesce(jsonb_object_agg(t.shooter_number, t.revision), '{}') from public.round_shooters t where t.round_id = pg_temp.id(p_round) $$;

create function pg_temp.history() returns text
language sql stable
as $$ select md5(coalesce(string_agg(to_jsonb(h)::text, ',' order by h.event_id), '')) from public.round_shooter_events h $$;

create function pg_temp.records() returns text
language sql stable
as $$
  select md5(
    coalesce((select string_agg(to_jsonb(u)::text, ',' order by u.round_id, u.user_id) from public.round_owners u), '')
    || '|' || coalesce((select string_agg(to_jsonb(s)::text, ',' order by s.distance_id, s.end_number, s.shot_number) from public.shots s), '')
    || '|' || coalesce((select string_agg(to_jsonb(e)::text, ',' order by e.event_id) from public.shot_events e), '')
    || '|' || coalesce((select string_agg(r.id || ':' || r.revision, ',' order by r.id) from public.rounds r), '')
    || '|' || coalesce((select string_agg(to_jsonb(v)::text, ',' order by v.event_id) from public.round_events v), '')
  )
$$;

create function pg_temp.assign(p_actor text, p_event int, p_round text, p_number int, p_user text) returns text
language sql
as $$
  select pg_temp.op(p_actor, format('select public.assign_round_shooter(%L, %L, %L::jsonb, %L)',
    pg_temp.ev(p_event), pg_temp.id(p_round), to_jsonb(p_number), pg_temp.id(p_user)), p_round, p_event)
$$;

create function pg_temp.unassign(p_actor text, p_event int, p_round text, p_user text) returns text
language sql
as $$
  select pg_temp.op(p_actor, format('select public.unassign_round_shooter(%L, %L, %L)',
    pg_temp.ev(p_event), pg_temp.id(p_round), pg_temp.id(p_user)), p_round, p_event)
$$;

-- ラウンドに距離を1つ作り、指定した番号の順に、矢と履歴を1本ずつ置く。
create function pg_temp.arrows(p_round text, p_numbers int[]) returns void
language plpgsql
as $$
declare
  v_distance uuid := gen_random_uuid();
begin
  insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
  values (v_distance, pg_temp.id(p_round), 'a', 70, 12, 3, pg_temp.face());
  insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
  select pg_temp.id(p_round), v_distance, 1, o, n, '9', 9 from unnest(p_numbers) with ordinality as v(n, o);
  insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision, shooter_number, score_str, score_int, set_fields)
  select gen_random_uuid(), pg_temp.id(p_round), v_distance, 1, o, 'RECORDED', pg_temp.id('A'), 1, n, '9', 9, array['score', 'shooter_number']
  from unnest(p_numbers) with ordinality as v(n, o);
end;
$$;

-- ラウンドの矢を、番号からたどった利用者と番号で表す。
create function pg_temp.arrow_users(p_round text) returns text
language sql
as $$
  select coalesce(string_agg(coalesce(i.alias, '-') || '/s' || s.shooter_number, ' ' order by s.end_number, s.shot_number), '')
  from public.shots s
  join public.round_shooters t on t.round_id = s.round_id and t.shooter_number = s.shooter_number
  left join sh_id i on i.id = t.user_id
  where s.round_id = pg_temp.id(p_round)
$$;

-- AS1: 空いている番号と、矢のある紐づかない射手2。BとEは番号を持たない。AS2: 同じ番号。AS3: 番号を持つ所有者。
-- AS4: 外す。AS5: 外すは所有者を指す。
select pg_temp.mk('AS1', array['A', 'B', 'E'], array['1:A', '2:-']);
select pg_temp.mk('AS2', array['A', 'B', 'C'], array['1:A']);
select pg_temp.mk('AS3', array['A'], array['1:A']);
select pg_temp.mk('AS4', array['A', 'E'], array['1:A']);
select pg_temp.mk('AS5', array['A', 'B', 'E'], array['1:A']);
select pg_temp.arrows('AS1', array[2, 2]);

select is(
  array[pg_temp.assign('E', 1001, 'AS1', 4, 'E'), pg_temp.assign('E', 1002, 'AS1', 2, 'B'), pg_temp.shooters('AS1'), pg_temp.arrow_users('AS1')],
  array['applied CREATED/s4/E/by E@1', 'applied UPDATED/s2/B/by E@2', '1:A 2:B 4:E', 'B/s2 B/s2'],
  '無い番号と紐づかない射手の番号への割り当ては、版1と2で所有者を結び付け、記録済みの矢はその所有者の矢になる'
);

select is(
  array[pg_temp.assign('A', 1003, 'AS2', 4, 'B'), pg_temp.assign('A', 1004, 'AS2', 4, 'C'), pg_temp.shooters('AS2'), pg_temp.owners('AS2')],
  array['applied CREATED/s4/B/by A@1', 'applied UPDATED/s4/C/by A@2', '1:A 4:C', 'A B C'],
  '同じ番号への割り当ては後のものが効き、前の人は番号を持たない所有者になる'
);

select is(
  array[pg_temp.assign('A', 1005, 'AS3', 2, 'A'), pg_temp.shooters('AS3')],
  array['INVARIANT', '1:A'],
  '番号を持つ所有者の別の番号への割り当ては効かず、番号は増えない'
);

select is(
  array[pg_temp.unassign('E', 1006, 'AS4', 'A'), pg_temp.shooters('AS4'), pg_temp.owners('AS4')],
  array['applied UPDATED/s1/-/by E@2', '1:-', 'A E'],
  'どの所有者も他の所有者の割り当てを外せ、番号は紐づかない射手になる'
);

select is(
  array[
    pg_temp.unassign('E', 1007, 'AS5', 'A'), pg_temp.assign('E', 1008, 'AS5', 1, 'B'),
    pg_temp.unassign('E', 1009, 'AS5', 'A'), pg_temp.shooters('AS5')
  ],
  array['applied UPDATED/s1/-/by E@2', 'applied UPDATED/s1/B/by E@3', 'INVARIANT', '1:B'],
  '外す操作は所有者を指し、番号を持たない所有者を外しても何も変わらない'
);

select pg_temp.act('A');
insert into sh_state select 'missing-argument', pg_temp.state();
select results_eq(
  $$select label || '=' || pg_temp.code(format(call, pg_temp.ev(1010), pg_temp.id('AS5'), pg_temp.id('E')))
    from (values
      (1, 'assign user null', 'select public.assign_round_shooter(%1$L, %2$L, ''4'', null)'),
      (2, 'assign user omitted', 'select public.assign_round_shooter(%1$L, %2$L, ''4'')'),
      (3, 'assign number omitted', 'select public.assign_round_shooter(%1$L, %2$L, p_user_id => %3$L)'),
      (4, 'unassign user null', 'select public.unassign_round_shooter(%1$L, %2$L, null)'),
      (5, 'unassign user omitted', 'select public.unassign_round_shooter(%1$L, %2$L)')
    ) as v(o, label, call) order by o$$,
  $$select label || '=PT422' from (values
      (1, 'assign user null'), (2, 'assign user omitted'), (3, 'assign number omitted'),
      (4, 'unassign user null'), (5, 'unassign user omitted')
    ) as v(o, label) order by o$$,
  '番号と相手の欠けた割り当てと外すはPT422で拒否する'
);
select is(pg_temp.state(), (select v from sh_state where n = 'missing-argument'), '欠けた操作の拒否は、何も変えない');

-- ============================================================
-- ラウンドから外れたとき
-- ============================================================

-- AL: 射手1=A、射手2=B。Eは番号を持たない。
select pg_temp.mk('AL', array['A', 'B', 'E'], array['1:A', '2:B']);
select pg_temp.arrows('AL', array[1, 2]);
insert into public.round_shooter_events (event_id, round_id, shooter_number, type, user_id, author_id, revision)
values (pg_temp.ev(1100), pg_temp.id('AL'), 1, 'CREATED', pg_temp.id('A'), pg_temp.id('A'), 1);

-- 紐づけ、版、更新日時を除く射手の行と、矢、矢の履歴の指紋。
create function pg_temp.kept(p_round text) returns text
language sql stable
as $$
  select md5(
    coalesce((select string_agg((to_jsonb(t) - 'updated_at' - 'user_id' - 'revision')::text, ',' order by t.shooter_number) from public.round_shooters t where t.round_id = pg_temp.id(p_round)), '')
    || '|' || coalesce((select string_agg(to_jsonb(s)::text, ',' order by s.distance_id, s.end_number, s.shot_number) from public.shots s where s.round_id = pg_temp.id(p_round)), '')
    || '|' || coalesce((select string_agg(to_jsonb(e)::text, ',' order by e.event_id) from public.shot_events e where e.round_id = pg_temp.id(p_round)), '')
  )
$$;

-- ラウンドの番号ごとの版を番号順に表す。
create function pg_temp.version_list(p_round text) returns text
language sql security definer
as $$
  select string_agg(t.shooter_number || '@' || t.revision, ' ' order by t.shooter_number)
  from public.round_shooters t where t.round_id = pg_temp.id(p_round)
$$;
insert into sh_state select 'leave', pg_temp.kept('AL');

set local role authenticated;
select pg_temp.act('A');
select is(
  public.leave_round(pg_temp.ev(1200), pg_temp.id('AL')),
  '{"revision":null,"applied":true,"reason":null}'::jsonb,
  '番号を持つ所有者は、他の所有者がいるラウンドから外れられる'
);
reset role;
set constraints all immediate;
set constraints all deferred;
select is(
  array[pg_temp.owners('AL'), pg_temp.shooters('AL'), pg_temp.version_list('AL'), pg_temp.history_rows('AL')],
  array['B E', '1:- 2:B', '1@2 2@1', 'CREATED/s1/A/e1100/by A@1 UPDATED/s1/-/e1200/by A@2'],
  '番号を持つ所有者が外れると、所有者の行が消えて紐づけが外れ、その番号の版が進んでUPDATEDが記録される'
);

insert into sh_state select 'numberless-leave', pg_temp.shooter_rows('AL') || '|' || pg_temp.history_rows('AL');
set local role authenticated;
select pg_temp.act('E');
select is(
  public.leave_round(pg_temp.ev(1201), pg_temp.id('AL')),
  '{"revision":null,"applied":true,"reason":null}'::jsonb,
  '番号を持たない所有者は、他の所有者がいるラウンドから外れられる'
);
reset role;
set constraints all immediate;
set constraints all deferred;
select is(
  array[pg_temp.owners('AL'), pg_temp.shooter_rows('AL') || '|' || pg_temp.history_rows('AL')],
  array['B', (select v from sh_state where n = 'numberless-leave')],
  '番号を持たない所有者が外れると、所有者の行だけが消え、射手と射手の変更履歴は変わらない'
);
select is(pg_temp.kept('AL'), (select v from sh_state where n = 'leave'), '外れても、番号、矢、矢の履歴は変わらない');

-- ============================================================
-- ラウンドの物理削除
-- ============================================================

select pg_temp.act('A');
set local role authenticated;
select public.record_shots(jsonb_build_array(pg_temp.rec(51, 'DP', 1, 1, '2'), pg_temp.rec(52, 'DP', 1, 2, '1')));
reset role;
insert into public.round_shooter_events (event_id, round_id, shooter_number, type, user_id, author_id, revision)
values (pg_temp.ev(1101), pg_temp.id('RP'), 1, 'CREATED', pg_temp.id('A'), pg_temp.id('A'), 1);
create temp table sh_other as
select (select count(*) from public.distances where round_id <> pg_temp.id('RP')) as distances,
  (select count(*) from public.shots where round_id <> pg_temp.id('RP')) as shots,
  (select count(*) from public.round_owners where round_id <> pg_temp.id('RP')) as users,
  (select count(*) from public.round_shooters where round_id <> pg_temp.id('RP')) as shooters,
  (select count(*) from public.round_shooter_events where round_id <> pg_temp.id('RP')) as history;
delete from public.shot_events where round_id = pg_temp.id('RP');
delete from public.distance_events where round_id = pg_temp.id('RP');
delete from public.round_events where round_id = pg_temp.id('RP');
delete from public.round_shooter_events where round_id = pg_temp.id('RP');
delete from public.rounds where id = pg_temp.id('RP');
select is(
  (select count(*) from public.distances where round_id = pg_temp.id('RP'))
    + (select count(*) from public.shots where round_id = pg_temp.id('RP'))
    + (select count(*) from public.round_owners where round_id = pg_temp.id('RP'))
    + (select count(*) from public.round_shooters where round_id = pg_temp.id('RP'))
    + (select count(*) from public.round_shooter_events where round_id = pg_temp.id('RP')),
  0::bigint,
  '履歴を消した後のラウンドの物理削除で、距離・矢・所有者・射手が残らない'
);
select is(
  array[
    (select count(*) from public.distances),
    (select count(*) from public.shots),
    (select count(*) from public.round_owners),
    (select count(*) from public.round_shooters),
    (select count(*) from public.round_shooter_events)
  ],
  (select array[distances, shots, users, shooters, history] from sh_other),
  'ラウンドの物理削除は、他のラウンドの行を消さない'
);

select * from finish();

rollback;
