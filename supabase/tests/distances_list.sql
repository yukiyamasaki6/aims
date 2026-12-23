-- 履歴の距離単位の取得の関数distances_listの振る舞いを確認する。
--   - 返す行（返すラウンドの、無効でない距離）、返す項目、小計
--   - 並び（日付の向き × 得点の向き、同値の並び）と絞り込み（距離の行と、種別・弓種・期間の受け渡し）
--   - ページの切り出し（続きの位置after、全ページの連結）と、ページの間の変更
--   - 所有者の名前（owner_names）、所有者の指定（p_owner_ids）の受け渡し
--   - 続きの位置に読めない距離の値を渡しても、読める距離だけを返すこと
--   - 小計入力の距離の小計と、近射を返さないこと
-- 返すラウンドの範囲（完了・無効でない・読める・所有者の指定）と、種別・弓種・期間の詳細はhistory_rounds.sql、history_read_visibility.sql、rounds_list.sqlで、関数の実行権限（anon、authenticated）はrls_matrix.sqlの関数表で固定している。

begin;

select plan(38);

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

-- 完了のラウンドと距離を作る。実施日の9時（p_created_atで変えられる）に作る。
-- p_rows は距離の行の配列で、項目は n=距離の別名、k=position_key、d=距離（nullは距離が判明しない）、e=総エンド数、a=射数/エンド、
-- f=的のID（省略時は屋外122cmの公式の的）、m=距離が判明しているか（省略時は真）、x=無効にした距離か、
-- i=距離のIDの末尾（省略時は無作為）、t=置く10点の矢の本数（小計は t * 10）。
-- 行は配列の順に挿入する（挿入順とIDの大小が違う入力を作るため）。
create function pg_temp.mkd(
  p_alias text, p_owner text, p_date date, p_format text, p_bow_type text, p_rows jsonb, p_created_at timestamptz default null
) returns void
language plpgsql
as $$
declare
  v_round uuid := pg_temp.id(p_alias);
  v_created timestamptz := coalesce(p_created_at, (p_date + time '09:00') at time zone 'UTC');
  v_row record;
  v_id uuid;
begin
  insert into public.rounds (id, name, date, created_at, format, bow_type, status)
  values (v_round, p_alias, p_date, v_created, p_format, p_bow_type, 'completed');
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
  end loop;
end;
$$;

-- 基準と向きの組（基準はdateかscore、向きはascかdesc、両方nullは日付の降順）を、日付の向きと得点の向きの2引数に写す。
-- 基準がscoreなら日付は降順・得点は向き、それ以外は日付は向き・得点は指定なしにする。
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
  p_from date default null, p_to date default null, p_distance jsonb default null,
  p_category text default null, p_weather text default null, p_wind text default null
) returns jsonb
language sql stable
as $$
  select public.distances_list(pg_temp.everyone(), pg_temp.date_direction(p_sort_key, p_sort_direction), pg_temp.score_direction(p_sort_key, p_sort_direction), p_format, p_bow_type, p_after, p_limit, p_from, p_to, p_distance, p_category, p_weather, p_wind)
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
    where sh.distance_id = ds.id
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

-- 日付の向きと得点の向きを指定し、返したafterで全ページをたどり、返した順に連結する。件数はp_sizesを順に使う（ページごとに違う）。
create function pg_temp.walk(p_date_direction text, p_score_direction text, p_sizes int[]) returns text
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
    v_page := public.distances_list(pg_temp.everyone(), p_date_direction, p_score_direction, null, null, v_after, p_sizes[v_n % cardinality(p_sizes) + 1], null, null, null);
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

-- Fixture: 本人Eが見える完了のラウンド。距離は全て実際にある形（屋外は6エンド×6射か12エンド×3射、インドアは10エンド×3射）で、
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
select pg_temp.mkd('A', 'E', '2026-09-10', 'outdoor', 'recurve',
  '[{"n":"A1","k":"1","d":50,"e":6,"a":6,"t":30},{"n":"A2","k":"2","d":30,"e":6,"a":6,"t":32}]');
select pg_temp.mkd('B', 'E', '2026-09-12', 'indoor', 'compound',
  '[{"n":"B1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":25},{"n":"B2","k":"2","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":25}]');
select pg_temp.mkd('C', 'E', '2026-09-12', 'outdoor', 'barebow',
  '[{"n":"C1","k":"1","d":70,"e":6,"a":6,"t":28},{"n":"C2","k":"2","d":50,"e":6,"a":6,"t":30}]',
  '2026-09-12 10:00+00');
select pg_temp.mkd('D', 'E', '2026-09-12', 'outdoor', 'recurve',
  '[{"n":"D1","k":"1","d":50,"e":6,"a":6,"t":30}]',
  '2026-09-12 10:00+00');
select pg_temp.mkd('L', 'E', '2026-09-13', 'outdoor', 'recurve',
  '[{"n":"L1","k":"1","d":50,"e":6,"a":6},{"n":"L2","k":"2","d":50,"e":6,"a":6,"m":false,"t":10},{"n":"L3","k":"3","d":null,"e":6,"a":6,"m":false,"t":5}]');
select pg_temp.mkd('F', 'E', '2026-09-14', 'outdoor', 'recurve',
  '[{"n":"F1","k":"1","d":50,"e":6,"a":6,"t":12},{"n":"F2","k":"2","d":30,"e":6,"a":6,"x":true,"t":10},{"n":"F3","k":"3","d":20,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('G', 'E', '2026-09-15', 'outdoor', 'compound', '[]');
select pg_temp.mkd('H', 'E', '2026-09-16', 'indoor', 'barebow',
  '[{"n":"H1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","i":"b2","t":10},{"n":"H2","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","i":"b1","t":20}]');
select pg_temp.mkd('I', 'E', '2026-09-17', 'outdoor', 'recurve',
  '[{"n":"I1","k":"1","d":50,"e":12,"a":3,"t":20},{"n":"I2","k":"2","d":50,"e":6,"a":6,"t":22}]');
select pg_temp.mkd('J', 'E', '2026-09-18', 'outdoor', 'recurve',
  '[{"n":"J1","k":"1","d":50,"e":6,"a":6,"f":"a1000000-0000-0000-0000-000000000002","t":18}]');
select pg_temp.mkd('Z', 'N', '2026-09-11', 'indoor', 'recurve',
  '[{"n":"Z1","k":"1","d":18,"e":10,"a":3,"f":"a1000000-0000-0000-0000-000000000004","t":22}]');
insert into public.round_owners (round_id, user_id) values (pg_temp.id('Z'), pg_temp.id('E'));
-- 距離の項目が属するラウンドの区分・天気・風を返すことの検証用に、Aだけ設定する。Zは既定（練習・天気なし・風なし）のままである。
update public.rounds set category = 'match', weather = 'light_rain', wind = 'strong' where id = pg_temp.id('A');

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.id('E')::text, true);

-- ============================================================
-- 返す行・項目・小計
-- ============================================================

select is(
  pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'A2'),
  jsonb_build_object('id', pg_temp.did('A2'), 'round_id', pg_temp.id('A'), 'name', 'A', 'date', '2026-09-10', 'format', 'outdoor', 'bow_type', 'recurve', 'distance', 30, 'is_marked', true, 'total', 320, 'owner_names', '[]'::jsonb,
    'category', 'match', 'weather', 'light_rain', 'wind', 'strong'),
  '1件の項目は、距離の値、属するラウンドの名前・実施日・種別・弓種・区分・天気・風、小計、所有者の名前を持つ'
);

select is(
  jsonb_build_array(
    pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'Z1') ?& array['category', 'weather', 'wind'],
    pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'Z1') -> 'category',
    pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'Z1') -> 'weather',
    pg_temp.item(pg_temp.list(null, null, null, null, null, 100), 'Z1') -> 'wind'),
  '[true, "practice", null, null]'::jsonb,
  '区分・天気・風を設定していないラウンドの距離は、区分が練習で、天気と風はキーを持ったままnullである'
);

select is(
  pg_temp.totals(pg_temp.list(null, null, null, null, null, 100)),
  'A1:300,A2:320,B1:250,B2:250,C1:280,C2:300,D1:300,F1:120,F3:100,H1:100,H2:200,I1:200,I2:220,J1:180,L1:0,L2:100,L3:50,Z1:220',
  '小計は、その距離の矢の点の和で、矢のない距離は0である（距離が判明しない距離も出し、小計を持つ）'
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
  '無効でない距離だけを1件ずつ返し（無効な距離F2を返さず、距離が0件のラウンドGは件を出さない）、既定の並びは日付の降順で、同じ日付はラウンドの作成時刻の新しい順、それも同じ（CとD）ならラウンドのIDの昇順、同じラウンドの中は番号の順である'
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

-- ============================================================
-- ラウンドの属性での絞り込み（距離が属するラウンドが対象。条件ごとの詳細はrounds_list.sqlが担い、ここでは受け渡しを確かめる）
-- ============================================================

select is(
  array[
    pg_temp.ids(pg_temp.list(null, null, 'outdoor', null, null, 100)),
    pg_temp.ids(pg_temp.list(null, null, null, 'barebow', null, 100)),
    pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, '2026-09-12', '2026-09-14'))
  ],
  array[
    'J1,I1,I2,F1,F3,L1,L2,L3,C1,C2,D1,A1,A2',
    'H2,H1,C1,C2',
    'F1,F3,L1,L2,L3,C1,C2,D1,B1,B2'
  ],
  '種別、弓種、期間(両端の当日を含む)で絞ると、属するラウンドが一致する距離を全て返す'
);

-- ============================================================
-- 距離の行（距離が対象）。画面は的を指定しない行の target_face_id を null で送る。
-- ============================================================

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50}')),
  'J1,I1,I2,F1,L1,C2,D1,A1',
  '距離だけの行は、距離が50mの距離を、属するラウンドの構成によらず全て返す（30m、70m、距離が判明しない距離、無効な距離は返らない）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50, "target_face_id": "a1000000-0000-0000-0000-000000000002"}')),
  'J1',
  '的を加えると、的が等しい距離だけを返す'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50, "target_face_id": null}')),
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 100, null, null, '{"distance": 50}')),
  '的がnullの行は、的の鍵が無い行と同じく、的を問わない'
);

-- ============================================================
-- ページの切り出し
-- ============================================================

select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 17)), '17:true', '全18件より1件少ない件数では、続きありにする');
select is(pg_temp.shape(pg_temp.list(null, null, null, null, null, 18)), '18:false', '全件と同じ件数では、続きなしにする');

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, null, 4)),
  'J1,I1,I2,H2',
  '先頭のページ（起点なし）は、並びの先頭から返す（同じ並びの値を持つH2とH1の間で切れる）'
);

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.list(null, null, null, null, null, 3) -> 'after', 3)),
  'H2,H1,F1',
  '返したafterを送り返すと、その距離より後を返す（同じラウンドの距離がページの境界をまたぐ）'
);

select is(pg_temp.walk('desc', null, array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'desc', null, null, null, 100)), '日付の降順: ページごとに件数が違っても、全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('asc', null, array[2, 3, 1]), pg_temp.ids(pg_temp.list('date', 'asc', null, null, null, 100)), '日付の昇順: 全ページの連結が1回の取得と一致し、同じ並びの値を持つH2とH1がページの境界で分かれても重複も抜けもない');
select is(pg_temp.walk('desc', 'desc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'desc', null, null, null, 100)), '得点の降順: 全ページの連結が1回の取得と一致する');
select is(pg_temp.walk('desc', 'asc', array[2, 3, 1]), pg_temp.ids(pg_temp.list('score', 'asc', null, null, null, 100)), '得点の昇順: 全ページの連結が1回の取得と一致する');

-- 得点の向きがあるとき、同じ小計の並びは日付の向きに従う。
select is(pg_temp.walk('asc', 'desc', array[2]), 'A2,A1,C2,D1,C1,B1,B2,Z1,I2,H2,I1,J1,F1,L2,F3,H1,L3,L1', '得点の降順・日付の昇順: 同じ小計は実施日の古い順で、件数2の全ページの連結もその順である');
select is(pg_temp.walk('asc', 'asc', array[2]), 'L1,L3,L2,F3,H1,F1,J1,H2,I1,Z1,I2,B1,B2,C1,A1,C2,D1,A2', '得点の昇順・日付の昇順: 同じ小計は実施日の古い順で、件数2の全ページの連結もその順である');

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, pg_temp.cursor('C1'), 10, null, null, '{"distance": 50}')),
  'C2,D1,A1',
  '続きの位置の距離（Cの70m）が距離の行の条件に一致しなくても、その値より後の一致する距離を返す'
);

-- ============================================================
-- ページの間の変更（利用者E）
-- ============================================================
-- この節の変更（I2の無効化、Iの削除、Hの入力中への戻し、Kの追加）は戻さない。後の節は利用者E以外のラウンドだけを使う。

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
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'H2,H1,F1',
  '続きの位置の距離が無効にされても、次のページが重複も抜けもなく続く'
);

reset role;
-- 続きの位置のラウンド（I）が削除された。
update public.rounds set disabled_at = now() where id = pg_temp.id('I');
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'H2,H1,F1',
  '続きの位置のラウンドが削除されても、次のページが続く'
);

reset role;
-- ラウンド（H）が完了でなくなった。
update public.rounds set status = 'in_progress' where id = pg_temp.id('H');
set local role authenticated;

select is(
  pg_temp.ids(pg_temp.list(null, null, null, null, (select after from dl_after), 3)),
  'F1,F3,L1',
  '続きの位置より後のラウンドが完了でなくなっても、次のページに抜けも重複も出ない'
);

reset role;
-- 続きの位置より前に、新しいラウンド（K）が完了した。
select pg_temp.mkd('K', 'E', '2026-09-30', 'outdoor', 'recurve', '[{"n":"K1","k":"1","d":50,"e":6,"a":6,"t":10}]');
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
-- 仲間のラウンド、所有者の名前、所有者の指定
-- ============================================================
-- 利用者MV（呼び出し元）、MM、MUは同じチーム。MA（名前あり）は別のチームで、下のラウンドOEの所有者である。MUはMVのチームのメンバーである。
--   OA: MVが所有者の完了。OB: MMだけが所有者の完了（2距離）。
--   OE: 所有者はMM、MV、MU、MAの順に加わる。加わった順は、利用者のIDの順とも名前の順とも違う。
--   OF: 所有者がMUだけの完了。

reset role;
insert into dl_id (alias, id)
select alias, ('c2000000-0000-0000-0000-' || lpad((900 + n)::text, 12, '0'))::uuid
from unnest(array['MV', 'MM', 'MA', 'MU', 'OA', 'OB', 'OE', 'OF', 'OT']) with ordinality as a(alias, n);

insert into auth.users (id) select id from dl_id where alias in ('MV', 'MM', 'MA', 'MU');
update public.users set name = 'Viewer' where id = pg_temp.id('MV');
update public.users set name = 'Zed' where id = pg_temp.id('MM');
update public.users set name = 'Aoi' where id = pg_temp.id('MA');
update public.users set name = 'Uma' where id = pg_temp.id('MU');
insert into public.teams (id, name) values (pg_temp.id('OT'), 'Owned Team');
insert into public.team_members (team_id, user_id, role) values
  (pg_temp.id('OT'), pg_temp.id('MV'), 'admin'), (pg_temp.id('OT'), pg_temp.id('MM'), 'member'), (pg_temp.id('OT'), pg_temp.id('MU'), 'member');

select pg_temp.mkd('OA', 'MV', '2026-08-06', 'outdoor', 'recurve', '[{"n":"OA1","k":"1","d":50,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('OB', 'MM', '2026-08-05', 'outdoor', 'recurve',
  '[{"n":"OB1","k":"1","d":50,"e":6,"a":6,"t":10},{"n":"OB2","k":"2","d":30,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('OE', 'MM', '2026-08-02', 'outdoor', 'recurve', '[{"n":"OE1","k":"1","d":50,"e":6,"a":6}]');
select pg_temp.mkd('OF', 'MU', '2026-08-01', 'outdoor', 'recurve', '[{"n":"OF1","k":"1","d":50,"e":6,"a":6}]');
-- OEの所有者が加わった時刻を明示する。
update public.round_owners set created_at = '2026-08-02 09:00+00' where round_id = pg_temp.id('OE') and user_id = pg_temp.id('MM');
insert into public.round_owners (round_id, user_id, created_at)
select pg_temp.id('OE'), pg_temp.id(v.usr), v.at::timestamptz
from (values ('MV', '2026-08-02 09:01+00'), ('MU', '2026-08-02 09:02+00'), ('MA', '2026-08-02 09:03+00')) as v (usr, at);

select set_config('request.jwt.claim.sub', pg_temp.id('MV')::text, true);
set local role authenticated;

create function pg_temp.owned_list(p_owner_ids uuid[]) returns jsonb
language sql stable
as $$ select public.distances_list(p_owner_ids, 'desc', null, null, null, null, 100, null, null, null) $$;

select is(
  (select array_agg(i.alias || '=' || (e.r ->> 'owner_names') order by e.ord)
   from jsonb_array_elements(pg_temp.owned_list(pg_temp.everyone()) -> 'distances') with ordinality as e(r, ord)
   join dl_dist i on i.id = (e.r ->> 'id')::uuid),
  array['OA1=["Viewer"]', 'OB1=["Zed"]', 'OB2=["Zed"]', 'OE1=["Zed", "Viewer", "Uma", "Aoi"]', 'OF1=["Uma"]'],
  'owner_namesは属するラウンドの所有者に加わった順の名前である'
);

select is(
  pg_temp.ids(pg_temp.owned_list(array[pg_temp.id('MM')])),
  'OB1,OB2,OE1',
  '所有者を指定すると、その利用者が所有者のラウンドの距離だけを返す'
);

-- ============================================================
-- 続きの位置は読める範囲を広げない（持ち主の権限で読むため、関数の中の判定を確かめる）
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
select pg_temp.mkd('QA', 'DV', '2026-09-01', 'outdoor', 'recurve', '[{"n":"QA1","k":"1","d":70,"e":6,"a":6,"t":10}]');
select pg_temp.mkd('QZ', 'DX', '2026-09-02', 'outdoor', 'recurve', '[{"n":"QZ1","k":"1","d":70,"e":6,"a":6,"t":20}]');
select pg_temp.mkd('QB', 'DV', '2026-09-03', 'outdoor', 'recurve', '[{"n":"QB1","k":"1","d":70,"e":6,"a":6,"t":30}]');
select set_config('request.jwt.claim.sub', pg_temp.id('DV')::text, true);
set local role authenticated;

-- 名前を決めていない唯一の所有者(DV)の距離は、空のowner_namesを持つ。
select is(
  (select e.r -> 'owner_names'
   from jsonb_array_elements(public.distances_list(array[pg_temp.id('DV')], 'desc', null, null, null, null, 100, null, null, null) -> 'distances') as e(r)
   join dl_dist i on i.id = (e.r ->> 'id')::uuid where i.alias = 'QA1'),
  '[]'::jsonb,
  '名前を決めていない唯一の所有者の名前は、owner_namesに含めない'
);

create function pg_temp.scoped(p_date text, p_score text, p_after jsonb) returns jsonb
language sql stable
as $$ select public.distances_list(pg_temp.everyone(), p_date, p_score, null, null, p_after, 10, null, null, null) $$;

select is(
  pg_temp.ids(pg_temp.scoped(v.d, v.s, pg_temp.cursor('QZ1', case when v.s is null then 'date' else 'score' end, coalesce(v.s, v.d)))),
  v.expected,
  '読めない距離の値を続きの位置にしても、その位置より後の読める距離だけを返す（日付の向き' || v.d || '、得点の向き' || coalesce(v.s, '指定なし') || '）'
)
from (values ('desc', null, 'QA1'), ('asc', null, 'QB1'), ('desc', 'desc', 'QA1'), ('desc', 'asc', 'QB1')) as v(d, s, expected);

-- ============================================================
-- 小計入力の距離と近射（利用者W）
-- ============================================================
-- WT: 小計300の小計入力の距離WT1と、未入力の小計入力の距離WT2(6エンド×6射)。WB: 射数120の近射。
reset role;
insert into dl_id (alias, id) values
  ('W', 'c2000000-0000-0000-0000-000000000171'),
  ('WT', 'c2000000-0000-0000-0000-000000000172'),
  ('WB', 'c2000000-0000-0000-0000-000000000173');
insert into auth.users (id) values (pg_temp.id('W'));
select pg_temp.mkd('WT', 'W', '2026-11-01', 'outdoor', 'recurve',
  '[{"n":"WT1","k":"1","d":70,"e":6,"a":6},{"n":"WT2","k":"2","d":50,"e":6,"a":6}]');
update public.distances set mode = 'total', total = 300 where id = pg_temp.did('WT1');
update public.distances set mode = 'total' where id = pg_temp.did('WT2');
insert into public.rounds (id, name, date, created_at, format, bow_type, status, mode, arrow_count) values
  (pg_temp.id('WB'), 'WB', '2026-11-02', '2026-11-02 09:00+00', 'outdoor', 'recurve', 'completed', 'blank_bale', 120);
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('WB'), pg_temp.id('W'), 1);
select set_config('request.jwt.claim.sub', pg_temp.id('W')::text, true);
set local role authenticated;

select is(
  pg_temp.totals(pg_temp.list(null, null, null, null, null, 100)),
  'WT1:300,WT2:0',
  '小計入力の距離の小計は入力した小計で、未入力の小計入力の距離の小計は0である'
);

select is(
  (select count(*) from jsonb_array_elements(pg_temp.list(null, null, null, null, null, 100) -> 'distances') as e(r)
   where (e.r ->> 'round_id')::uuid = pg_temp.id('WB')),
  0::bigint,
  '近射のラウンドは、距離単位の一覧に行を出さない'
);

select * from finish();

rollback;
