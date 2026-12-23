-- ラウンドの分離(split_round)が、新しいラウンドに書く内容と、元のラウンドを変えないことを確認する。
-- 認可と所有者の変化はrpc_matrix.sql、唯一の所有者の拒否はround_roles.sql、実行権限はrls_matrix.sqlで固定する。

begin;

select plan(13);

create temp table sr_id (alias text primary key, id uuid not null);
insert into sr_id (alias, id) values
  ('U',   'a7000000-0000-0000-0000-000000000001'),
  ('O',   'a7000000-0000-0000-0000-000000000002'),
  ('R',   'a7000000-0000-0000-0000-000000000101'),
  ('R27', 'a7000000-0000-0000-0000-000000000102'),
  ('D1',  'a7000000-0000-0000-0000-000000000201'),
  ('D2',  'a7000000-0000-0000-0000-000000000202'),
  ('D3',  'a7000000-0000-0000-0000-000000000203'),
  ('DX',  'a7000000-0000-0000-0000-000000000204'),
  ('RB',  'a7000000-0000-0000-0000-000000000103'),
  ('RT',  'a7000000-0000-0000-0000-000000000104'),
  ('DT',  'a7000000-0000-0000-0000-000000000205'),
  ('DU',  'a7000000-0000-0000-0000-000000000206'),
  ('F1',  'a1000000-0000-0000-0000-000000000001'),
  ('F2',  'a1000000-0000-0000-0000-000000000002');

grant select, insert on sr_id to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from sr_id where alias = p_alias $$;

-- ============================================================
-- fixture
-- ============================================================
-- R: 呼び出し元U(射手2)と他の所有者O(射手1)の完了したfieldのラウンド。
--   有効な距離は表示順にD1、D2、D3。D1とD2はposition_keyが同じで、IDが大きいD2を先に作る。DXは削除済みの距離。
--   D2の1エンド目のマス2は、記録してから消した矢である。D1の1エンド目のマス1とD3の2エンド目のマス1(余白のM)は着弾位置を持つ。
-- 履歴の日時は過去にして、分離で書く履歴と区別する。
insert into auth.users (id) select id from sr_id where alias in ('U', 'O');

insert into public.rounds (id, name, date, format, bow_type, category, weather, wind, status, created_at, updated_at) values
  (pg_temp.id('R'), 'Split Source', '2026-01-01', 'field', 'compound', 'match', 'snow', 'medium', 'completed', '2026-01-02 03:04:05+00', '2026-01-03 03:04:05+00');
insert into public.round_owners (round_id, user_id, shooter_number) values
  (pg_temp.id('R'), pg_temp.id('U'), 2),
  (pg_temp.id('R'), pg_temp.id('O'), 1);
insert into public.round_invites (round_id, code, expires_at) values
  (pg_temp.id('R'), 'ABCDEFGH2345', now() + interval '1 day');

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at) values
  (pg_temp.id('D2'), pg_temp.id('R'), 'b', 50, 6, 6, pg_temp.id('F1'), true, null),
  (pg_temp.id('D1'), pg_temp.id('R'), 'b', 30, 5, 3, pg_temp.id('F2'), true, null),
  (pg_temp.id('D3'), pg_temp.id('R'), 'c', null, 4, 4, pg_temp.id('F1'), false, null),
  (pg_temp.id('DX'), pg_temp.id('R'), 'a', 70, 6, 6, pg_temp.id('F1'), true, '2026-01-03 00:00:00+00');

insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y)
select pg_temp.id('R'), pg_temp.id(v.distance), v.end_number, v.shot_number, v.shooter_number, v.score_str, v.score_int, v.x, v.y
from (values
  ('D1', 1, 1, 1, 'X', 10, 0.5, -1.25),
  ('D1', 1, 2, 2, 'M', 0, null, null),
  ('D1', 2, 1, 2, '7', 7, null, null),
  ('D2', 1, 1, 1, '9', 9, null, null),
  ('D3', 1, 1, 2, 'X', 10, null, null),
  ('D3', 2, 1, 1, 'M', 0, -60, 40),
  ('DX', 1, 1, 1, '8', 8, null, null)
) as v(distance, end_number, shot_number, shooter_number, score_str, score_int, x, y);

insert into public.round_events (event_id, round_id, type, author_id, set_fields, name, date, format, bow_type, status, created_at, updated_at) values
  (gen_random_uuid(), pg_temp.id('R'), 'CREATED', pg_temp.id('O'), null, 'Split Source', '2026-01-01', 'field', 'compound', null, '2026-01-02', '2026-01-02'),
  (gen_random_uuid(), pg_temp.id('R'), 'UPDATED', pg_temp.id('O'), array['status'], null, null, null, null, 'completed', '2026-01-02', '2026-01-02');

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, created_at, updated_at)
select gen_random_uuid(), round_id, id, 'CREATED', pg_temp.id('O'), position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, '2026-01-02', '2026-01-02'
from public.distances where round_id = pg_temp.id('R');
insert into public.distance_events (event_id, round_id, distance_id, type, author_id, created_at, updated_at) values
  (gen_random_uuid(), pg_temp.id('R'), pg_temp.id('DX'), 'DISABLED', pg_temp.id('O'), '2026-01-03', '2026-01-03');

insert into public.shot_events (event_id, round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, x, y, set_fields, created_at, updated_at)
select gen_random_uuid(), round_id, distance_id, 'RECORDED', pg_temp.id('O'), end_number, shot_number, shooter_number, score_str, score_int, x, y, array['score', 'shooter_number', 'position'], '2026-01-02', '2026-01-02'
from public.shots where round_id = pg_temp.id('R');
insert into public.shot_events (event_id, round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, set_fields, created_at, updated_at) values
  (gen_random_uuid(), pg_temp.id('R'), pg_temp.id('D2'), 'RECORDED', pg_temp.id('O'), 1, 2, 1, '6', 6, array['score', 'shooter_number', 'position'], '2026-01-02', '2026-01-02'),
  (gen_random_uuid(), pg_temp.id('R'), pg_temp.id('D2'), 'CLEARED', pg_temp.id('O'), 1, 2, 1, null, null, null, '2026-01-03', '2026-01-03');

-- R27: position_keyを振り直す式の26個目と27個目の境界を確認する、距離が27個のfieldのラウンド。距離長が表示順を表し、IDは表示順と逆に並ぶ。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R27'), 'Split Many', '2026-01-01', 'field', 'recurve');
insert into public.round_owners (round_id, user_id) values
  (pg_temp.id('R27'), pg_temp.id('U')),
  (pg_temp.id('R27'), pg_temp.id('O'));
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id)
select ('a7000000-0000-0000-0000-' || lpad((1000 - n)::text, 12, '0'))::uuid, pg_temp.id('R27'), lpad(n::text, 12, '0'), n, 6, 6, pg_temp.id('F1')
from generate_series(1, 27) as n;

-- RB: 射数120の近射。RT: 小計300の小計入力の距離DTと、未入力の小計入力の距離DUを持つラウンド。
insert into public.rounds (id, name, date, format, bow_type, mode, arrow_count) values
  (pg_temp.id('RB'), 'Split Blank Bale', '2026-01-01', 'outdoor', 'recurve', 'blank_bale', 120),
  (pg_temp.id('RT'), 'Split Total', '2026-01-01', 'outdoor', 'recurve', 'target', null);
insert into public.round_owners (round_id, user_id) values
  (pg_temp.id('RB'), pg_temp.id('U')),
  (pg_temp.id('RB'), pg_temp.id('O')),
  (pg_temp.id('RT'), pg_temp.id('U')),
  (pg_temp.id('RT'), pg_temp.id('O'));
insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, mode, total) values
  (pg_temp.id('DT'), pg_temp.id('RT'), 'a', 70, 6, 6, pg_temp.id('F1'), 'total', 300),
  (pg_temp.id('DU'), pg_temp.id('RT'), 'b', 50, 6, 6, pg_temp.id('F1'), 'total', null);

-- 元のラウンドの、分離で変えない内容。
create function pg_temp.source_snapshot() returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'rounds', (select jsonb_agg(to_jsonb(t)) from public.rounds t where t.id = pg_temp.id('R')),
    'distances', (select jsonb_agg(to_jsonb(t) order by t.id) from public.distances t where t.round_id = pg_temp.id('R')),
    'shots', (select jsonb_agg(to_jsonb(t) order by t.distance_id, t.end_number, t.shot_number) from public.shots t where t.round_id = pg_temp.id('R')),
    'round_invites', (select jsonb_agg(to_jsonb(t)) from public.round_invites t where t.round_id = pg_temp.id('R')),
    'round_events', (select jsonb_agg(to_jsonb(t) order by t.seq) from public.round_events t where t.round_id = pg_temp.id('R')),
    'distance_events', (select jsonb_agg(to_jsonb(t) order by t.seq) from public.distance_events t where t.round_id = pg_temp.id('R')),
    'shot_events', (select jsonb_agg(to_jsonb(t) order by t.seq) from public.shot_events t where t.round_id = pg_temp.id('R'))
  )
$$;

create temp table sr_before as select pg_temp.source_snapshot() as snapshot;

-- ============================================================
-- 分離
-- ============================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('U')::text, true);

insert into sr_id (alias, id) select 'NEW', public.split_round(pg_temp.id('R'));

reset role;

select is(
  (select to_jsonb(r) - 'id' - 'updated_at' from public.rounds r where r.id = pg_temp.id('NEW')),
  (select to_jsonb(r) - 'id' - 'updated_at' from public.rounds r where r.id = pg_temp.id('R')),
  '新しいラウンドの名前、日付、種別、弓種、区分、天気、風、状態、作成日時は元と同じで、削除されていない'
);

-- 距離は 距離長/エンド数x射数/的の末尾4桁/Marked/削除済み[エンド#マス:点数=点/s射手番号@着弾位置] で、表示順に表す。着弾位置が無ければ@-である。
select is(
  (select string_agg(
    format('%s/%sx%s/%s/%s/%s[%s]', coalesce(d.distance::text, '-'), d.total_ends, d.arrows_per_end, right(d.target_face_id::text, 4),
      d.is_marked::text, (d.disabled_at is not null)::text,
      coalesce((
        select string_agg(format('%s#%s:%s=%s/s%s@%s', s.end_number, s.shot_number, s.score_str, s.score_int, s.shooter_number,
            coalesce(s.x || ',' || s.y, '-')),
          ' ' order by s.end_number, s.shot_number)
        from public.shots s where s.distance_id = d.id
      ), '')),
    ' | ' order by d.position_key, d.id)
  from public.distances d where d.round_id = pg_temp.id('NEW')),
  '30/5x3/0002/true/false[1#1:X=10/s1@0.50,-1.25 1#2:M=0/s2@- 2#1:7=7/s2@-]'
    || ' | 50/6x6/0001/true/false[1#1:9=9/s1@-]'
    || ' | -/4x4/0001/false/false[1#1:X=10/s2@- 2#1:M=0/s1@-60.00,40.00]',
  '距離の構成と矢(着弾位置を含む)は元の表示順のまま複製し、削除済みの距離と消した矢は持たない'
);

select is(
  (select count(*) from public.round_invites where round_id = pg_temp.id('NEW')),
  0::bigint,
  '招待コードは引き継がない'
);

select bag_eq(
  $$select name, date, format, bow_type, status from public.rounds where id = pg_temp.id('NEW')$$,
  $$select c.name, c.date, c.format, c.bow_type, u.status
    from public.round_events c
    join public.round_events u on u.round_id = c.round_id and u.type = 'UPDATED'
    where c.round_id = pg_temp.id('NEW') and c.type = 'CREATED'$$,
  '新しいラウンドの現在値は、ラウンドの履歴と一致する'
);

select bag_eq(
  $$select id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
    from public.distances where round_id = pg_temp.id('NEW')$$,
  $$select distance_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
    from public.distance_events where round_id = pg_temp.id('NEW')$$,
  '新しい距離の現在値は、距離の履歴と一致する'
);

select bag_eq(
  $$select distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y
    from public.shots where round_id = pg_temp.id('NEW')$$,
  $$select distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y
    from public.shot_events where round_id = pg_temp.id('NEW')$$,
  '新しい矢の現在値は、矢の履歴と一致する'
);

-- now()はトランザクションの開始の時刻で、分離の呼び出しより前である。
select is(
  (select string_agg(format('%s %s %s author=%s new=%s x%s', kind, type, fields, author, is_new, n), '; ' order by kind, type)
  from (
    select kind, type, coalesce(array_to_string(set_fields, ','), '-') as fields,
      a.alias as author, (created_at >= now())::text as is_new, count(*) as n
    from (
      select 'round' as kind, type, set_fields, author_id, created_at from public.round_events where round_id = pg_temp.id('NEW')
      union all
      select 'distance', type, set_fields, author_id, created_at from public.distance_events where round_id = pg_temp.id('NEW')
      union all
      select 'shot', type, set_fields, author_id, created_at from public.shot_events where round_id = pg_temp.id('NEW')
    ) as history
    join sr_id a on a.id = history.author_id
    group by 1, 2, 3, 4, 5
  ) as summary),
  'distance CREATED - author=U new=true x3'
    || '; round CREATED - author=U new=true x1'
    || '; round UPDATED status author=U new=true x1'
    || '; shot RECORDED score,shooter_number,position author=U new=true x6',
  '新しいラウンドの履歴は、分離した本人が分離の時刻に作成した内容だけである'
);

select is(
  (select format('%s/%s/%s', category, weather, wind) from public.round_events where round_id = pg_temp.id('NEW') and type = 'CREATED'),
  'match/snow/medium',
  '新しいラウンドの作成の履歴は、元の区分、天気、風を持つ'
);

select is(
  (select string_agg(type, ' ' order by seq) from public.round_events where round_id = pg_temp.id('NEW')),
  'CREATED UPDATED',
  '完了のラウンドの履歴は、作成、状態の変更の順に記録する'
);

select is(
  pg_temp.source_snapshot(),
  (select snapshot from sr_before),
  '元のラウンドの内容、招待コード、履歴は変わらない'
);

set local role authenticated;

insert into sr_id (alias, id) select 'NEW27', public.split_round(pg_temp.id('R27'));

reset role;

select is(
  (select array[
    string_agg(position_key, ' ' order by position_key, id),
    string_agg(distance::text, ' ' order by position_key, id)
  ] from public.distances where round_id = pg_temp.id('NEW27')),
  array[
    'a b c d e f g h i j k l m n o p q r s t u v w x y z za',
    (select string_agg(n::text, ' ' order by n) from generate_series(1, 27) as n)
  ],
  '27個目の距離の並び順の値はzaになり、距離の順は元と一致する'
);

set local role authenticated;

insert into sr_id (alias, id) select 'NEWB', public.split_round(pg_temp.id('RB'));
insert into sr_id (alias, id) select 'NEWT', public.split_round(pg_temp.id('RT'));

reset role;

select is(
  (select format('%s/%s', mode, arrow_count) from public.rounds where id = pg_temp.id('NEWB')),
  'blank_bale/120',
  '近射を分離すると、新しいラウンドは種類と射数を写す'
);

select is(
  (select string_agg(format('%s/%s', mode, coalesce(total::text, '-')), ' ' order by position_key, id)
  from public.distances where round_id = pg_temp.id('NEWT')),
  'total/300 total/-',
  '小計入力の距離を分離すると、新しい距離は入力方式と小計(未入力を含む)を写す'
);

select * from finish();

rollback;
