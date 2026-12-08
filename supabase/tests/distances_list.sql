-- 履歴の距離単位の取得の関数distances_listの振る舞いを確認する。
--   - 返す行（完了かつ無効でないラウンドの、無効でない距離）、返す項目、小計
--   - 並び（基準 × 向き、同値の並び）と絞り込み（種別、弓種、期間、距離の行）
--   - ページの切り出し（続きの位置after、全ページの連結）と、ページの間の変更
--   - 権限（読めるラウンドだけ。自分と仲間が所有者のラウンド）、続きの位置が読めない行の値・引数が未知のとき
--   - 所有者の名前（owner_names）、所有者の指定（p_owner_ids）
-- 関数の実行権限（anon、authenticated）はrls_matrix.sqlの関数表で固定している。

begin;

select plan(77);

-- 利用者とラウンドの別名。距離の別名は、ラウンドの別名に番号を付けた形（A1、A2）にする。
create temp table dl_id (alias text primary key, id uuid not null);
insert into dl_id (alias, id) values
  ('E', 'c2000000-0000-0000-0000-000000000001'),
  ('N', 'c2000000-0000-0000-0000-000000000002'),
  ('A', 'c2000000-0000-0000-0000-000000000101'),
  ('B', 'c2000000-0000-0000-0000-000000000102'),
  ('C', 'c2000000-0000-0000-0000-000000000103'),
  ('D', 'c2000000-0000-0000-0000-000000000104'),
  ('L', 'c2000000-0000-0000-0000-000000000105'),
  ('F', 'c2000000-0000-0000-0000-000000000106'),
  ('G', 'c2000000-0000-0000-0000-000000000107'),
  ('H', 'c2000000-0000-0000-0000-000000000108'),
  ('I', 'c2000000-0000-0000-0000-000000000109'),
  ('J', 'c2000000-0000-0000-0000-00000000010a'),
  ('K', 'c2000000-0000-0000-0000-00000000010b'),
  ('P', 'c2000000-0000-0000-0000-000000000110'),
  ('X', 'c2000000-0000-0000-0000-000000000111'),
  ('Y', 'c2000000-0000-0000-0000-000000000112'),
  ('Z', 'c2000000-0000-0000-0000-000000000113');

-- 距離の別名とID。mkdが距離を作るたびに入れる。
create temp table dl_dist (alias text primary key, id uuid not null);

grant select on dl_id, dl_dist to authenticated;

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from dl_id where alias = p_alias $$;

create function pg_temp.did(p_alias text) returns uuid
language sql stable
as $$ select id from dl_dist where alias = p_alias $$;

-- ラウンドと距離を作る。実施日の9時（p_created_atで変えられる）に作る。
-- p_rows は距離の行の配列で、項目は n=距離の別名、k=position_key、d=距離（nullは距離が判明しない）、e=総エンド数、a=射数/エンド、
-- f=的のID（省略時は屋外122cmの公式の的）、m=距離が判明しているか（省略時は真）、x=無効にした距離か、
-- i=距離のIDの末尾（省略時は無作為）、t=置く10点の矢の本数（小計は t * 10）、dx=置く無効な10点の矢の本数。
-- 行は配列の順に挿入する（挿入順とIDの大小が違う入力を作るため）。
create function pg_temp.mkd(
  p_alias text, p_owner text, p_date date, p_format text, p_bow_type text, p_status text, p_rows jsonb,
  p_disabled boolean default false, p_created_at timestamptz default null
) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_created timestamptz := coalesce(p_created_at, (p_date + time '09:00') at time zone 'UTC');
  v_row record;
  v_id uuid;
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status, disabled_at)
  values (v_round, p_alias, p_date, v_created, p_format, p_bow_type, p_status, case when p_disabled then v_created end);
  insert into public.round_owners (round_id, user_id, shooter_number) values (v_round, pg_temp.id(p_owner), 1);
  for v_row in select e.v from jsonb_array_elements(p_rows) with ordinality as e(v, ord) order by e.ord loop
    v_id := coalesce('d2000000-0000-0000-0000-' || lpad(v_row.v ->> 'i', 12, '0'), gen_random_uuid()::text)::uuid;
    insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, disabled_at)
    values (v_id, v_round, v_row.v ->> 'k', (v_row.v ->> 'd')::int, (v_row.v ->> 'e')::int, (v_row.v ->> 'a')::int,
      coalesce((v_row.v ->> 'f')::uuid, 'a1000000-0000-0000-0000-000000000001'::uuid), coalesce((v_row.v ->> 'm')::boolean, true),
      case when (v_row.v ->> 'x')::boolean then v_created end);
    insert into dl_dist (alias, id) values (v_row.v ->> 'n', v_id);
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    select v_round, v_id, (i - 1) / (v_row.v ->> 'a')::int + 1, (i - 1) % (v_row.v ->> 'a')::int + 1, 1, 'X', 10
    from generate_series(1, coalesce((v_row.v ->> 't')::int, 0)) as i;
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, disabled_at)
    select v_round, v_id, (v_row.v ->> 'e')::int, i, 1, 'X', 10, now()
    from generate_series(1, coalesce((v_row.v ->> 'dx')::int, 0)) as i;
  end loop;
end;
$$;

-- 基準と向きの組を、日付の向きと得点の向きの2引数に写す（基準がscoreなら日付は降順・得点は向き、それ以外は日付は向き・得点は指定なし。向きがasc以外なら降順）。
-- 期待値を基準と向きの組で表すテストを、この2引数で呼ぶための写しである。
create function pg_temp.date_direction(p_sort_key text, p_sort_direction text) returns text
language sql immutable
as $$ select case when p_sort_key = 'score' then 'desc' when p_sort_direction = 'asc' then 'asc' else 'desc' end $$;

create function pg_temp.score_direction(p_sort_key text, p_sort_direction text) returns text
language sql immutable
as $$ select case when p_sort_key = 'score' then case when p_sort_direction = 'asc' then 'asc' else 'desc' end end $$;

-- 全ての利用者（dl_idの全ID。利用者でないIDは一致しない）を所有者に指定し、利用者で絞り込まない。
create function pg_temp.everyone() returns uuid[]
language sql stable
as $$ select array_agg(id) from dl_id $$;

-- 引数は、基準、向き、種別、弓種、続きの位置、件数、期間（p_from、p_to）、距離の行（p_distance）。
-- 期間以降は任意で、指定しなければ絞り込まない。所有者は全員を指定する。
create function pg_temp.list(
  p_sort_key text, p_sort_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit int,
  p_from date default null, p_to date default null, p_distance jsonb default null
) returns jsonb
language sql stable
as $$
  select public.distances_list(pg_temp.everyone(), pg_temp.date_direction(p_sort_key, p_sort_direction), pg_temp.score_direction(p_sort_key, p_sort_direction), p_format, p_bow_type, p_after, p_limit, p_from, p_to, p_distance)
$$;

-- 距離の並びの値で作った続きの位置（サーバーが返すafterと同じ形）。読めない距離の値も作れるよう、持ち主の権限で読む。
create function pg_temp.cursor(p_alias text, p_sort_key text default null, p_sort_direction text default null) returns jsonb
language sql stable security definer
as $$
  select jsonb_build_object(
    'v1', case when s.dir is not null then t.total * s.dir else (r.date - date '2000-01-01') * d.dir end,
    'v2', case when s.dir is not null then (r.date - date '2000-01-01') * d.dir else 0 end,
    'created_at', r.created_at,
    'round_id', r.id,
    'position_key', ds.position_key,
    'id', ds.id)
  from public.distances ds
  join public.rounds r on r.id = ds.round_id
  cross join (select case pg_temp.date_direction(p_sort_key, p_sort_direction) when 'asc' then 1 else -1 end as dir) d
  cross join (select case pg_temp.score_direction(p_sort_key, p_sort_direction) when 'asc' then 1 when 'desc' then -1 end as dir) s
  cross join lateral (
    select coalesce(sum(sh.score_int), 0) as total
    from public.shots sh
    where sh.distance_id = ds.id and sh.disabled_at is null
  ) t
  where ds.id = (select id from dl_dist where alias = p_alias)
$$;

-- 返した距離の別名を、返した順に並べる。
create function pg_temp.ids(p_page jsonb) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias, ',' order by e.ord), '')
  from jsonb_array_elements(p_page -> 'distances') with ordinality as e(r, ord)
  join dl_dist i on i.id = (e.r ->> 'id')::uuid
$$;

create function pg_temp.totals(p_page jsonb) returns text
language sql stable
as $$
  select coalesce(string_agg(i.alias || ':' || (e.r ->> 'total'), ',' order by i.alias), '')
  from jsonb_array_elements(p_page -> 'distances') as e(r)
  join dl_dist i on i.id = (e.r ->> 'id')::uuid
$$;

-- 件数と続きの有無。
create function pg_temp.shape(p_page jsonb) returns text
language sql stable
as $$ select jsonb_array_length(p_page -> 'distances') || ':' || (jsonb_typeof(p_page -> 'after') = 'object') $$;

-- 1件の項目。距離の別名で選ぶ。
create function pg_temp.item(p_page jsonb, p_alias text) returns jsonb
language sql stable
as $$
  select e.r
  from jsonb_array_elements(p_page -> 'distances') as e(r)
  where (e.r ->> 'id')::uuid = pg_temp.did(p_alias)
$$;

-- 返したafterで全ページをたどり、返した順に連結する。件数はp_sizesを順に使う（ページごとに違う）。
create function pg_temp.walk(
  p_sort_key text, p_sort_direction text, p_sizes int[],
  p_from date default null, p_to date default null, p_distance jsonb default null
) returns text
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids text := '';
  v_n int := 0;
  v_pages text;
begin
  loop
    v_page := pg_temp.list(p_sort_key, p_sort_direction, null, null, v_after, p_sizes[v_n % cardinality(p_sizes) + 1], p_from, p_to, p_distance);
    v_pages := pg_temp.ids(v_page);
    v_ids := v_ids || case when v_ids = '' or v_pages = '' then '' else ',' end || v_pages;
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
    v_n := v_n + 1;
    exit when v_n > 50;
  end loop;
  return v_ids;
end;
$$;

insert into auth.users (id) values (pg_temp.id('E')), (pg_temp.id('N'));

-- Fixture: 本人Eが見える完了のラウンド（無効でない）。距離は全て実際にある形（屋外は6エンド×6射か12エンド×3射、インドアは10エンド×3射）で、
-- 小計は、10点の矢の本数で作る（矢の点そのものは検証の対象ではない）。実施日は、既定の並びの検証以外では一意にする。
--   A: 屋外・リカーブ 09-10。A1=50m(300)→A2=30m(320)。ラウンドの合計620は小計のどちらとも違う
--   B: インドア・コンパウンド 09-12。B1=18m(250)→B2=18m(250)。同じラウンドに同じ距離が2つ、小計が同値
--   C: 屋外・ベアボウ 09-12(10:00)。C1=70m(280)→C2=50m(300)。Bと実施日が同じ
--   D: 屋外・リカーブ 09-12(10:00)。D1=50m(300)。Cと実施日・作成時刻が同じで、IDだけが大きい。C2と小計が同値
--   L: 屋外・リカーブ 09-13。L1=50m(0、矢なし)→L2=距離が判明しない(無印で距離50、100)→L3=距離が判明しない(距離なし、50)
--   F: 屋外・リカーブ 09-14。F1=50m(120。無効な10点の矢を1本足してある)→無効な30m(矢は10点)→F3=20m(100)
--   G: 屋外・コンパウンド 09-15。距離なし
--   H: インドア・ベアボウ 09-16。position_keyが同じ2つの距離。H1(100)は先に挿入されIDが大きく、H2(200)は後に挿入されIDが小さい
--   I: 屋外・リカーブ 09-17。I1=50m 12エンド×3射(200)→I2=50m 6エンド×6射(220)。射数/エンドが違う
--   J: 屋外・リカーブ 09-18。J1=50m(180)。的が屋外80cm
--   Z: Nが射手の完了で、Eが番号を持たない所有者。インドア・リカーブ 09-11。Z1=18m(220)
-- 返さない行: P（入力中）、X（削除済み）、Y（Nだけが属する完了）。
select pg_temp.mkd('A', 'E', '2026-09-10', 'outdoor', 'recurve', 'completed',
  '[{"n":"A1","k":"1","d":50,"e":6,"a":6,"t":30},{"n":"A2","k":"2","d":30,"e":6,"a":6,"t":32}]');
select pg_temp.mkd('B', 'E', '2026-09-12', 'indoor', 'compound', 'completed',
  '[{"n":"B1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":25},{"n":"B2","k":"2","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":25}]');
select pg_temp.mkd('C', 'E', '2026-09-12', 'outdoor', 'barebow', 'completed',
  '[{"n":"C1","k":"1","d":70,"e":6,"a":6,"t":28},{"n":"C2","k":"2","d":50,"e":6,"a":6,"t":30}]',
  false, '2026-09-12 10:00+00');
select pg_temp.mkd('D', 'E', '2026-09-12', 'outdoor', 'recurve', 'completed',
  '[{"n":"D1","k":"1","d":50,"e":6,"a":6,"t":30}]',
  false, '2026-09-12 10:00+00');
select pg_temp.mkd('L', 'E', '2026-09-13', 'outdoor', 'recurve', 'completed',
  '[{"n":"L1","k":"1","d":50,"e":6,"a":6},{"n":"L2","k":"2","d":50,"e":6,"a":6,"m":false,"t":10},{"n":"L3","k":"3","d":null,"e":6,"a":6,"m":false,"t":5}]');
select pg_temp.mkd('F', 'E', '2026-09-14', 'outdoor', 'recurve', 'completed',
  '[{"n":"F1","k":"1","d":50,"e":6,"a":6,"t":12,"dx":1},{"n":"F2","k":"2","d":30,"e":6,"a":6,"x":true,"t":10},{"n":"F3","k":"3","d":20,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('G', 'E', '2026-09-15', 'outdoor', 'compound', 'completed', '[]');
select pg_temp.mkd('H', 'E', '2026-09-16', 'indoor', 'barebow', 'completed',
  '[{"n":"H1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","i":"b2","t":10},{"n":"H2","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","i":"b1","t":20}]');
select pg_temp.mkd('I', 'E', '2026-09-17', 'outdoor', 'recurve', 'completed',
  '[{"n":"I1","k":"1","d":50,"e":12,"a":3,"t":20},{"n":"I2","k":"2","d":50,"e":6,"a":6,"t":22}]');
select pg_temp.mkd('J', 'E', '2026-09-18', 'outdoor', 'recurve', 'completed',
  '[{"n":"J1","k":"1","d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000002","t":18}]');
select pg_temp.mkd('Z', 'N', '2026-09-11', 'indoor', 'recurve', 'completed',
  '[{"n":"Z1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":22}]');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('Z'), pg_temp.id('E'));
select pg_temp.mkd('P', 'E', '2026-09-19', 'outdoor', 'recurve', 'in_progress', '[{"n":"P1","k":"1","d":50,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('X', 'E', '2026-09-20', 'outdoor', 'recurve', 'completed', '[{"n":"X1","k":"1","d":50,"e":6,"a":6,"t":10}]', true);
select pg_temp.mkd('Y', 'N', '2026-09-21', 'outdoor', 'recurve', 'completed', '[{"n":"Y1","k":"1","d":50,"e":6,"a":6,"t":10}]');

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 返す行・項目・小計
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100)),
  'J1,I1,I2,H2,H1,F1,F3,L1,L2,L3,C1,C2,D1,B1,B2,Z1,A1,A2',
  '完了で無効でないラウンドの、無効でない距離だけを1件ずつ返す（入力中・削除済み・属さないラウンド・無効な距離を返さず、番号を持たない所有者のラウンドの距離を返し、距離が0件のラウンドは件を出さない）'
);

select is(
  (select array_agg(k order by k) from jsonb_object_keys(pg_temp.list(null, null, null, null, null, 100)) as k),
  array['after', 'distances'],
  '戻り値の項目は distances と after だけである'
);

select is(
  (select array_agg(k order by k) from jsonb_object_keys(pg_temp.list(null, null, null, null, null, 100) -> 'distances' -> 0) as k),
  array['bow_type', 'date', 'distance', 'format', 'id', 'is_marked', 'name', 'owner_names', 'round_id', 'total'],
  '1件の項目は距離のID・属するラウンドのID・名前・実施日・種別・弓種・距離・無印か・小計・所有者の名前だけで、作成時刻・矢・的・距離の番号を含まない'
);

select is(
  pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'A2'),
  jsonb_build_object('id', pg_temp.did('A2'), 'round_id', pg_temp.id('A'), 'name', 'A', 'date', '2026-09-10', 'format', 'outdoor', 'bow_type', 'recurve', 'distance', 30, 'is_marked', true, 'total', 320, 'owner_names', '[]'::jsonb),
  '1件の項目は、距離の値、属するラウンドの名前・実施日・種別・弓種、小計、所有者の名前を持つ'
);

select is(
  pg_temp.totals(pg_temp.list(null, null, null, null, null, 100)),
  'A1:300,A2:320,B1:250,B2:250,C1:280,C2:300,D1:300,F1:120,F3:100,H1:100,H2:200,I1:200,I2:220,J1:180,L1:0,L2:100,L3:50,Z1:220',
  '小計は、その距離の無効でない矢の点の和で、無効な矢を数えず、矢のない距離は0である（距離が判明しない距離も出し、小計を持つ）'
);

select is(
  jsonb_build_array(pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'L2') -> 'distance', pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'L2') -> 'is_marked',
    pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'L3') -> 'distance', pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'L3') -> 'is_marked'),
  '[50, false, null, false]'::jsonb,
  '距離が判明しない距離は、距離の値（入っていれば50、なければnull）と is_marked が偽の項目として返る'
);

-- ============================================================
-- 並び
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100)),
  'J1,I1,I2,H2,H1,F1,F3,L1,L2,L3,C1,C2,D1,B1,B2,Z1,A1,A2',
  '既定の並びは日付の降順で、同じ日付はラウンドの作成時刻の新しい順、それも同じ（CとD）ならラウンドのIDの昇順、同じラウンドの中は番号の順である'
);

select is(
  pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100)),
  'A1,A2,Z1,C1,C2,D1,B1,B2,L1,L2,L3,F1,F3,H2,H1,I1,I2,J1',
  '日付の昇順でも、同じ日付はラウンドの作成時刻の新しい順、ラウンドのIDの昇順、同じラウンドの中は番号の順である'
);

select is(
  pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)),
  'A2,C2,D1,A1,C1,B1,B2,I2,Z1,I1,H2,J1,F1,H1,F3,L2,L3,L1',
  '得点の降順は小計で並び、同値はラウンドの実施日の新しい順、作成時刻の新しい順、ラウンドのID、番号の順である（B1とB2、C2とD1とA1）'
);

select is(
  pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100)),
  'L1,L3,H1,F3,L2,F1,J1,I1,H2,I2,Z1,B1,B2,C1,C2,D1,A1,A2',
  '得点の昇順でも、同値の並びは向きによらず変わらず、ラウンドの鍵は新しい順である'
);

select is(
  pg_temp.ids(pg_temp.list('name', 'up', null, null, null, 100)),
  'J1,I1,I2,H2,H1,F1,F3,L1,L2,L3,C1,C2,D1,B1,B2,Z1,A1,A2',
  '未知の基準と向きは、例外にならず既定の並び（日付の降順）になる'
);

-- ============================================================
-- ラウンドの属性での絞り込み（距離が属するラウンドが対象）
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, 'outdoor', null, null, 100)),
  'J1,I1,I2,F1,F3,L1,L2,L3,C1,C2,D1,A1,A2',
  '種別で絞ると、属するラウンドが一致する距離を全て返す（屋外）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, 'indoor', null, null, 100)),
  'H2,H1,B1,B2,Z1',
  '種別で絞ると、属するラウンドが一致する距離を全て返す（インドア）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, 'barebow', null, 100)),
  'H2,H1,C1,C2',
  '弓種で絞ると、属するラウンドが一致する距離を全て返す'
);

select is(
  pg_temp.ids(pg_temp.list('score', 'desc', 'indoor', 'compound', null, 100)),
  'B1,B2',
  '種別と弓種の両方に一致するラウンドの距離だけを返し、並べ替えと同時に指定できる'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, '2026-09-12')),
  'J1,I1,I2,H2,H1,F1,F3,L1,L2,L3,C1,C2,D1,B1,B2',
  '期間の開始日だけを指定すると、その日以降（当日を含む）のラウンドの距離を返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, '2026-09-11')),
  'Z1,A1,A2',
  '期間の終了日だけを指定すると、その日以前（当日を含む）のラウンドの距離を返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, '2026-09-12', '2026-09-14')),
  'F1,F3,L1,L2,L3,C1,C2,D1,B1,B2',
  '開始日と終了日の両方を指定すると、両端の当日を含む範囲のラウンドの距離を返す'
);

select is(
  pg_temp.list(null, null, null, null, null, 10, '2026-09-13', '2026-09-12'),
  '{"after": null, "distances": []}'::jsonb,
  '開始日が終了日より後なら、例外にせず、空で続きなしを返す'
);

-- ============================================================
-- 距離の行（距離が対象）
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50}')),
  'J1,I1,I2,F1,L1,C2,D1,A1',
  '距離だけの行は、距離が50mの距離を、属するラウンドの構成によらず全て返す（30m、70m、距離が判明しない距離、無効な距離は返らない）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50, "arrows_per_end": 3}')),
  'J1,I1,I2,F1,L1,C2,D1,A1',
  '射数/エンドは比べない（鍵があっても無視する）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50, "target_face_id": "a1000000-0000-0000-0000-000000000002"}')),
  'J1',
  '的を加えると、的が等しい距離だけを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50, "target_face_id": null}')),
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50}')),
  '外した項目（nullの項目）は、鍵が無い項目と同じく、問わない'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 18, "target_face_id": "a1000000-0000-0000-0000-000000000004"}')),
  'H2,H1,B1,B2,Z1',
  '距離と的を両方加えた行は、両方が等しい距離だけを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, null)),
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100)),
  '距離の行がnullなら、指定なしと同じ結果になる'
);

-- ============================================================
-- ページの切り出し
-- ============================================================

select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 5)), '5:true', '全18件より少ない件数では、その件数だけ返して続きありにする');
select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 17)), '17:true', '全件より1件少ない件数では、続きありにする');
select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 18)), '18:false', '全件と同じ件数では、続きなしにする');
select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 19)), '18:false', '全件より多い件数では、全件を返して続きなしにする');

select is(
  pg_temp.list(null, null, null, null, null, 5) -> 'after',
  pg_temp.cursor('H1'),
  '続きがあるときのafterは、返した最後の距離の並びの値（v1、v2、作成時刻、ラウンドのID、距離の位置、ID）である'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 4)),
  'J1,I1,I2,H2',
  '先頭のページ（起点なし）は、並びの先頭から返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.list(null, null, null, null, null, 3) -> 'after', 3)),
  'H2,H1,F1',
  '返したafterを送り返すと、その距離より後を返す（同じラウンドの距離がページの境界をまたぐ）'
);

select is(pg_temp.walk('date', 'desc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'desc', null, null, null, 100)), '日付の降順、条件なし: ページごとに件数が違っても、全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('date', 'asc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100)), '日付の昇順、条件なし: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('score', 'desc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)), '得点の降順、条件なし: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('score', 'asc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100)), '得点の昇順、条件なし: 全ページの連結が1回の取得と一致する');

select is(pg_temp.walk('date', 'desc', array[1, 2], p_distance => '{"distance": 50}'), pg_temp.ids(pg_temp.list('date', 'desc', null, null, null, 100, p_distance => '{"distance": 50}')), '日付の降順、距離の行あり: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('date', 'asc', array[1, 2], p_distance => '{"distance": 50}'), pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100, p_distance => '{"distance": 50}')), '日付の昇順、距離の行あり: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('score', 'desc', array[1, 2], p_distance => '{"distance": 50}'), pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100, p_distance => '{"distance": 50}')), '得点の降順、距離の行あり: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('score', 'asc', array[1, 2], p_distance => '{"distance": 50}'), pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100, p_distance => '{"distance": 50}')), '得点の昇順、距離の行あり: 全ページの連結が1回の取得と一致する');



select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.cursor('C1'), 10, null, null, '{"distance": 50}')),
  'C2,D1,A1',
  '続きの位置の距離（Cの70m）が距離の行の条件に一致しなくても、その値より後の一致する距離を返す'
);

-- ============================================================
-- 続きの位置が読めない距離の値
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.cursor('Y1'), 100)),
  'J1,I1,I2,H2,H1,F1,F3,L1,L2,L3,C1,C2,D1,B1,B2,Z1,A1,A2',
  '自分が属さないラウンドの距離（Y1、最新）の値を続きの位置にしても、その位置より後の読める距離だけを返し、Y1自身は返さない'
);

-- ============================================================
-- 権限
-- ============================================================

select set_config('request.jwt.claim.sub', pg_temp.id('N')::text, true);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100)),
  'Y1,Z1',
  '利用者を切り替えると、その利用者が属するラウンドの距離だけを返し、Eだけが属するラウンドの距離を返さない'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50}')),
  'Y1',
  '距離の行を指定しても、属するラウンドの距離だけを返す'
);

select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- ページの間の変更（利用者E）
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 3)),
  'J1,I1,I2',
  'ページの間の変更の前: 先頭のページの最後は I2 である'
);

create temp table dl_after as select pg_temp.list(null, null, null, null, null, 3) -> 'after' as after;
grant select on dl_after to authenticated;

reset role;
-- 続きの位置の距離（I2）が無効にされた。
update public.distances set disabled_at = now() where id = pg_temp.did('I2');
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'H2,H1,F1',
  '続きの位置の距離が無効にされても、次のページが重複も抜けもなく続く'
);

reset role;
-- 続きの位置のラウンド（I）が削除された。
update public.rounds set disabled_at = now() where id = pg_temp.id('I');
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'H2,H1,F1',
  '続きの位置のラウンドが削除されても、次のページが続く'
);

reset role;
-- ラウンド（H）が完了でなくなった。
update public.rounds set status = 'in_progress' where id = pg_temp.id('H');
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'F1,F3,L1',
  '続きの位置より後のラウンドが完了でなくなっても、次のページに抜けも重複も出ない'
);

reset role;
-- 続きの位置より前に、新しいラウンド（K）が完了した。
select pg_temp.mkd('K', 'E', '2026-09-30', 'outdoor', 'recurve', 'completed', '[{"n":"K1","k":"1","d":50,"e":6,"a":6,"t":10}]');
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'F1,F3,L1',
  '続きの位置より前に新しい距離が完了して現れても、次のページに重複して現れない'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 2)),
  'K1,J1',
  '先頭から取り直すと、新しく完了した距離が先頭に現れる'
);

-- ============================================================
-- 日付の向きと得点の向き
-- ============================================================

reset role;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);
set local role authenticated;

-- 独立のorder byによる正解。得点の向きがあるとき、第1キーは小計、第2キーは実施日。ないとき、第1キーは実施日。同値は作成時刻の新しい順、ラウンドのID、距離の(position_key, id)。
create function pg_temp.expected(p_date_direction text, p_score_direction text) returns text
language sql stable
as $$
  select string_agg(i.alias, ',' order by
    case when p_score_direction is not null then t.total * (case p_score_direction when 'asc' then 1 else -1 end)
      else (r.date - date '2000-01-01') * (case p_date_direction when 'asc' then 1 else -1 end) end,
    case when p_score_direction is not null then (r.date - date '2000-01-01') * (case p_date_direction when 'asc' then 1 else -1 end) else 0 end,
    r.created_at desc, r.id, d.position_key, d.id)
  from public.rounds r
  join public.distances d on d.round_id = r.id and d.disabled_at is null
  join dl_dist i on i.id = d.id
  cross join lateral (
    select coalesce(sum(s.score_int), 0) as total
    from public.shots s where s.distance_id = d.id and s.disabled_at is null
  ) t
  where r.status = 'completed' and r.disabled_at is null
$$;

create function pg_temp.list2(p_date_direction text, p_score_direction text, p_limit int, p_after jsonb default null) returns jsonb
language sql stable
as $$ select public.distances_list(pg_temp.everyone(), p_date_direction, p_score_direction, null, null, p_after, p_limit) $$;

create function pg_temp.walk2(p_date_direction text, p_score_direction text, p_limit int) returns text
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_ids text := '';
  v_n int := 0;
  v_pages text;
begin
  loop
    v_page := pg_temp.list2(p_date_direction, p_score_direction, p_limit, v_after);
    v_pages := pg_temp.ids(v_page);
    v_ids := v_ids || case when v_ids = '' or v_pages = '' then '' else ',' end || v_pages;
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
    v_n := v_n + 1;
    exit when v_n > 100;
  end loop;
  return v_ids;
end;
$$;

select is(pg_temp.ids(pg_temp.list2(d, s, 100)), pg_temp.expected(d, s), '日付の向き' || d || '、得点の向き' || coalesce(s, '指定なし') || ': 1回の取得が独立のorder byと一致する')
from (values ('asc', null), ('desc', null), ('asc', 'asc'), ('asc', 'desc'), ('desc', 'asc'), ('desc', 'desc')) as v(d, s);

select is(pg_temp.walk2(d, s, 2), pg_temp.expected(d, s), '日付の向き' || d || '、得点の向き' || coalesce(s, '指定なし') || ': 件数2の全ページの連結が独立のorder byと一致する')
from (values ('asc', null), ('desc', null), ('asc', 'asc'), ('asc', 'desc'), ('desc', 'asc'), ('desc', 'desc')) as v(d, s);

select isnt(pg_temp.expected('asc', 'desc'), pg_temp.expected('desc', 'desc'), '小計が同点の距離の並びは、日付の向きで変わる（得点の降順・日付の昇順は同点が古い順）');

select is(pg_temp.ids(pg_temp.list2('up', null, 100)), pg_temp.ids(pg_temp.list2('desc', null, 100)), '日付の向きがasc以外（未知）なら降順になる');
select is(pg_temp.ids(pg_temp.list2('asc', 'up', 100)), pg_temp.ids(pg_temp.list2('asc', null, 100)), '得点の向きがasc・desc以外（未知）なら指定なしになる');

-- ============================================================
-- 仲間のラウンド、所有者の名前、所有者の指定
-- ============================================================
-- 利用者MV（呼び出し元）、MM、MUは同じチーム。MA（名前あり）は別のチームで、下のラウンドOEの所有者である。MUは名前を決めていない。
--   OA: MVが所有者の完了。OB: MMだけが所有者の完了（2距離）。OC: MMの入力中。
--   OE: 所有者はMM、MV、MU（名前なし）、MAの順に加わる。加わった順は、利用者のIDの順とも名前の順とも違う。
--   OF: 所有者がMU（名前なし）だけの完了。

reset role;
insert into dl_id (alias, id)
select alias, ('c2000000-0000-0000-0000-' || lpad((900 + n)::text, 12, '0'))::uuid
from unnest(array['MV', 'MM', 'MA', 'MU', 'OA', 'OB', 'OC', 'OE', 'OF', 'OT']) with ordinality as a(alias, n);

insert into auth.users (id) select id from dl_id where alias in ('MV', 'MM', 'MA', 'MU');
update public.users set name = 'Viewer' where id = pg_temp.id('MV');
update public.users set name = 'Zed' where id = pg_temp.id('MM');
update public.users set name = 'Aoi' where id = pg_temp.id('MA');
insert into public.teams (id, name) values (pg_temp.id('OT'), 'Owned Team');
insert into public.team_members (team_id, user_id, role) values
  (pg_temp.id('OT'), pg_temp.id('MV'), 'admin'), (pg_temp.id('OT'), pg_temp.id('MM'), 'member'), (pg_temp.id('OT'), pg_temp.id('MU'), 'member');

select pg_temp.mkd('OA', 'MV', '2026-08-06', 'outdoor', 'recurve', 'completed', '[{"n":"OA1","k":"1","d":50,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('OB', 'MM', '2026-08-05', 'outdoor', 'recurve', 'completed',
  '[{"n":"OB1","k":"1","d":50,"e":6,"a":6,"t":10},{"n":"OB2","k":"2","d":30,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('OC', 'MM', '2026-08-04', 'outdoor', 'recurve', 'in_progress', '[{"n":"OC1","k":"1","d":50,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('OE', 'MM', '2026-08-02', 'outdoor', 'recurve', 'completed', '[{"n":"OE1","k":"1","d":50,"e":6,"a":6}]');
select pg_temp.mkd('OF', 'MU', '2026-08-01', 'outdoor', 'recurve', 'completed', '[{"n":"OF1","k":"1","d":50,"e":6,"a":6}]');
-- OEの所有者が加わった時刻を明示する。
update public.round_owners set created_at = '2026-08-02 09:00+00' where round_id = pg_temp.id('OE') and user_id = pg_temp.id('MM');
insert into public.round_owners (round_id, user_id, created_at)
select pg_temp.id('OE'), pg_temp.id(v.usr), v.at::timestamptz
from (values ('MV', '2026-08-02 09:01+00'), ('MU', '2026-08-02 09:02+00'), ('MA', '2026-08-02 09:03+00')) as v (usr, at);

select set_config('request.jwt.claim.sub', pg_temp.id('MV')::text, true);
set local role authenticated;

create function pg_temp.owned_list(p_owner_ids uuid[], p_limit int default 100, p_after jsonb default null) returns jsonb
language sql stable
as $$ select public.distances_list(p_owner_ids, 'desc', null, null, null, p_after, p_limit) $$;

create function pg_temp.owned_walk(p_owner_ids uuid[], p_limit int) returns text
language plpgsql stable
as $$
declare
  v_page jsonb;
  v_after jsonb := null;
  v_pages text[] := '{}';
begin
  for v_n in 1..20 loop
    v_page := pg_temp.owned_list(p_owner_ids, p_limit, v_after);
    v_pages := v_pages || pg_temp.ids(v_page);
    exit when jsonb_typeof(v_page -> 'after') is distinct from 'object';
    v_after := v_page -> 'after';
  end loop;
  return array_to_string(v_pages, '|');
end;
$$;

select is(
  pg_temp.ids(pg_temp.owned_list(pg_temp.everyone())),
  'OA1,OB1,OB2,OE1,OF1',
  '自分と仲間が所有者の完了の距離を返し、仲間の入力中の距離は返さない'
);

select is(
  (select array_agg(i.alias || '=' || (e.r ->> 'owner_names') order by e.ord)
   from jsonb_array_elements(pg_temp.owned_list(pg_temp.everyone()) -> 'distances') with ordinality as e(r, ord)
   join dl_dist i on i.id = (e.r ->> 'id')::uuid),
  array['OA1=["Viewer"]', 'OB1=["Zed"]', 'OB2=["Zed"]', 'OE1=["Zed", "Viewer", "Aoi"]', 'OF1=[]'],
  'owner_namesは属するラウンドの所有者に加わった順の名前で、名前を決めていない所有者を除き、該当がなければ空の配列である'
);

select is(
  pg_temp.owned_list(null),
  '{"after": null, "distances": []}'::jsonb,
  '所有者の指定がnullなら、1件も返さない（既定は無く、画面が必ず送る）'
);

select is(
  pg_temp.ids(pg_temp.owned_list(array[pg_temp.id('MM')])),
  'OB1,OB2,OE1',
  '所有者を指定すると、その利用者が所有者のラウンドの距離だけを返す'
);

select is(
  pg_temp.owned_walk(array[pg_temp.id('MM')], 2),
  'OB1,OB2|OE1',
  '所有者を指定して件数より多いときは、全ページの連結が1回の取得と一致する'
);

-- ============================================================
-- 引数のIDは読める範囲を広げない（持ち主の権限で読むため、関数の中の判定を確かめる）
-- ============================================================
-- DVは呼び出し元、DXはどのチームも共にしない利用者。DXの距離は、実施日も小計もDVの2件の間にある。
reset role;
insert into dl_id (alias, id) values
  ('DV', 'c2000000-0000-0000-0000-000000000161'),
  ('DX', 'c2000000-0000-0000-0000-000000000162'),
  ('QA', 'c2000000-0000-0000-0000-000000000163'),
  ('QZ', 'c2000000-0000-0000-0000-000000000164'),
  ('QB', 'c2000000-0000-0000-0000-000000000165');
insert into auth.users (id) values (pg_temp.id('DV')), (pg_temp.id('DX'));
select pg_temp.mkd('QA', 'DV', '2026-09-01', 'outdoor', 'recurve', 'completed', '[{"n":"QA1","k":"1","d":70,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('QZ', 'DX', '2026-09-02', 'outdoor', 'recurve', 'completed', '[{"n":"QZ1","k":"1","d":70,"e":6,"a":6,"t":20}]');
select pg_temp.mkd('QB', 'DV', '2026-09-03', 'outdoor', 'recurve', 'completed', '[{"n":"QB1","k":"1","d":70,"e":6,"a":6,"t":30}]');
select set_config('request.jwt.claim.sub', pg_temp.id('DV')::text, true);
set local role authenticated;

create function pg_temp.scoped(p_date text, p_score text, p_after jsonb default null, p_owner_ids uuid[] default null) returns jsonb
language sql stable
as $$ select public.distances_list(coalesce(p_owner_ids, pg_temp.everyone()), p_date, p_score, null, null, p_after, 10) $$;

select is(
  pg_temp.scoped('desc', null, p_owner_ids => array[pg_temp.id('DX')]),
  '{"after": null, "distances": []}'::jsonb,
  '所有者の指定がチーム外の利用者だけなら、1件も返さない'
);

select is(
  pg_temp.ids(pg_temp.scoped('desc', null, p_owner_ids => array[pg_temp.id('DV'), pg_temp.id('DX')])),
  'QB1,QA1',
  '所有者の指定にチーム外の利用者を足しても、その距離は返さない'
);

select is(
  pg_temp.ids(pg_temp.scoped(v.d, v.s, pg_temp.cursor('QZ1', case when v.s is null then 'date' else 'score' end, coalesce(v.s, v.d)))),
  v.expected,
  '読めない距離の値を続きの位置にしても、その位置より後の読める距離だけを返す（日付の向き' || v.d || '、得点の向き' || coalesce(v.s, '指定なし') || '）'
)
from (values ('desc', null, 'QA1'), ('asc', null, 'QB1'), ('desc', 'desc', 'QA1'), ('desc', 'asc', 'QB1')) as v(d, s, expected);

select set_config('request.jwt.claim.sub', '', true);

select is(
  pg_temp.scoped('desc', null),
  '{"after": null, "distances": []}'::jsonb,
  '利用者IDの無い呼び出しは、1件も返さない'
);

select * from finish();

rollback;
