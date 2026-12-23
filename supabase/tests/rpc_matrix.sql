-- RPCの「RPC × 観点 × アクター」マトリクステスト。
-- 現在の挙動を期待値表として固定し、RPCの変更を表の差分として見えるようにする。
-- 個別のデータの振る舞い（イベントの順序、射影、CASCADEなど）は rounds.sql で確認し、このファイルは全体の一覧性を担う。
--
-- 観点
--   success: 正常系。権限のある実行者が有効な入力で呼ぶ
--   unauthorized: 権限なし。操作が許されない利用者か、許されない状態の対象に呼ぶ(PT403)
--   conflict: 今の状態では行えない。名前を決めていない、相手が同じチームでない、招待コードに一致しないなど(PT409)
--   invalid: 不正・無効な入力。権限のある実行者が、拒否される入力（契約の不一致はPT422）、または効かない入力（応答のreasonで返し、何も記録しない）で呼ぶ
--   idempotent: 冪等性。同じevent_idで2回呼び、2回目も成功してイベントが増えない
--     save_round_as_presetはevent_idを持たないため、同じ入力の重複保存の扱いを固定する
-- アクター(ラウンド)
--   number_owner: 射手の番号1を持つ所有者。numberless_owner: 番号を持たない所有者
--   reader: 所有者でなく、所有者(番号1のE)と同じチームのメンバーとして読めるだけの利用者
--   numberless_teammate: 所有者でなく、番号を持たない所有者Aとだけ同じチームのメンバーとして読めるだけの利用者。読める範囲が広がっても書き込めないことを、代表のRPCで固定する
-- アクター(チーム)
--   team_admin: 対象のチームの管理者(管理者はもう1人いる)。team_member: 管理者でないメンバー
--   outsider: 対象のチームのメンバーでない、別のチームの管理者。nameless: 名前を決めていない利用者
--   anonの実行拒否は rls_matrix.sql の関数EXECUTE表が固定済みのため、ここでは扱わない
--
-- 実測は 'ok' か 'error:[SQLSTATE]<文言>' に正規化し、呼び出し後の状態（イベント件数、射影の値）と併せて期待値表と比較する。
-- 文言は、関数とトリガーが定める識別子(英小文字と_)だけを固定する。
-- PostgreSQLが作る制約や権限の文言は版で変わり得るため固定せず、'error:[23514]' のようにSQLSTATEだけを固定する。
-- 成功した呼び出しは、戻り値の要約（効いたか、効いた項目、効かなかった項目と理由）を状態の末尾に付けて固定する。
-- 拒否された呼び出しの状態は、サブトランザクションの巻き戻し後に測る。RPCが例外にせず黙って成功した場合は、状態の変化として検出される。

begin;

select plan(1);

-- ============================================================
-- fixture
-- ============================================================
-- 識別子は別名で扱う。呼び出しSQLと期待値では '@R1' のように別名で参照し、q() が実際のuuidへ置き換える。
--   E/A/N: 番号1を持つ所有者・番号を持たない所有者・読めるだけの利用者(Eと同じチーム)
--   M: EとAの両方と同じチームの、所有者でない利用者。F: 以前はEと同じチームで、今はAとだけ同じチームの利用者
--   R1/R2: outdoorのラウンドとfieldのラウンド（番号1を持つ所有者E、番号を持たない所有者A）
--   R3/R4: 所有者がEだけ(番号1)と、番号を持たない所有者Aだけのラウンド
--   TG/TN/TO: 対象のチーム(招待コードあり)、招待コードの無い対象のチーム、別のチーム。TR/TR2は管理者、TMB/TMB2はメンバー、
--   TOUTは別のチームの管理者、TNNは名前を決めていない利用者
--   D1: R1の距離（得点なし）、D2: R1の距離（得点2件）、D3: R2のUnmarkedの距離（得点1件）
--   RN/DN/DN2: 作成系RPCが新規に作るラウンド・距離。DEV/DEV2はその初期距離のイベントID
--   EV1〜EV3: 呼び出しごとのevent_id。ケースは巻き戻されるため、ケース間で使い回せる
--   矢はIDでなくマス(距離、エンド、番号)で指す。D2の1エンド目のマス1・2とD3の1エンド目のマス1に矢がある
--   F1/F2: シードの的。UNKNOWN: どこにも存在しないID
--   RB: Eが番号1の所有者の近射のラウンド(射数0)
--   DT: R1の屋外の小計入力の距離(6エンド×6射・F1、小計300)。DU: R1の屋外の小計入力の距離(6エンド×6射・F1、未入力)
--   DF: R2のフィールドの小計入力の距離(12エンド×3射・F10、未入力)。F10: シードのフィールドの的(最高点6)
create temp table rpc_id (alias text primary key, id uuid not null);
insert into rpc_id (alias, id) values
  ('E',       'c0000000-0000-0000-0000-000000000001'),
  ('A',       'c0000000-0000-0000-0000-000000000002'),
  ('N',       'c0000000-0000-0000-0000-000000000003'),
  ('R1',      'c0000000-0000-0000-0000-000000000010'),
  ('R2',      'c0000000-0000-0000-0000-000000000011'),
  ('D1',      'c0000000-0000-0000-0000-000000000021'),
  ('D2',      'c0000000-0000-0000-0000-000000000022'),
  ('D3',      'c0000000-0000-0000-0000-000000000023'),
  ('RN',      'c0000000-0000-0000-0000-000000000030'),
  ('DN',      'c0000000-0000-0000-0000-000000000040'),
  ('DN2',     'c0000000-0000-0000-0000-000000000041'),
  ('EV1',     'c0000000-0000-0000-0000-0000000000e1'),
  ('EV2',     'c0000000-0000-0000-0000-0000000000e2'),
  ('EV3',     'c0000000-0000-0000-0000-0000000000e3'),
  ('DEV',     'c0000000-0000-0000-0000-0000000000d1'),
  ('DEV2',    'c0000000-0000-0000-0000-0000000000d2'),
  ('M',       'c0000000-0000-0000-0000-000000000004'),
  ('F',       'c0000000-0000-0000-0000-000000000005'),
  ('R3',      'c0000000-0000-0000-0000-000000000012'),
  ('R4',      'c0000000-0000-0000-0000-000000000013'),
  ('T1',      'c0000000-0000-0000-0000-000000000051'),
  ('T2',      'c0000000-0000-0000-0000-000000000052'),
  ('TR',      'c0000000-0000-0000-0000-000000000061'),
  ('TR2',     'c0000000-0000-0000-0000-000000000062'),
  ('TMB',     'c0000000-0000-0000-0000-000000000063'),
  ('TMB2',    'c0000000-0000-0000-0000-000000000064'),
  ('TOUT',    'c0000000-0000-0000-0000-000000000065'),
  ('TNN',     'c0000000-0000-0000-0000-000000000066'),
  ('TG',      'c0000000-0000-0000-0000-000000000071'),
  ('TN',      'c0000000-0000-0000-0000-000000000072'),
  ('TO',      'c0000000-0000-0000-0000-000000000073'),
  ('F1',      'a1000000-0000-0000-0000-000000000001'),
  ('F2',      'a1000000-0000-0000-0000-000000000002'),
  ('F10',     'a1000000-0000-0000-0000-000000000010'),
  ('RB',      'c0000000-0000-0000-0000-000000000014'),
  ('DT',      'c0000000-0000-0000-0000-000000000024'),
  ('DU',      'c0000000-0000-0000-0000-000000000025'),
  ('DF',      'c0000000-0000-0000-0000-000000000026'),
  ('UNKNOWN', 'c0000000-0000-0000-0000-0000000000ff');

create function pg_temp.id(p_alias text) returns uuid
language sql stable
as $$ select id from rpc_id where alias = p_alias $$;

insert into auth.users (id)
select id from rpc_id where alias in ('E', 'A', 'N', 'M', 'F', 'TR', 'TR2', 'TMB', 'TMB2', 'TOUT', 'TNN');
update public.users u set name = i.alias from rpc_id i where u.id = i.id and i.alias <> 'TNN';

-- 既存の状態はイベントログと射影を揃えて、RPCを経由せず接続ロールで直接INSERTする。
insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R1'), 'Matrix Outdoor', '2026-01-01', 'outdoor', 'recurve'),
  (pg_temp.id('R2'), 'Matrix Field', '2026-01-01', 'field', 'recurve');

insert into public.rounds (id, name, date, format, bow_type) values
  (pg_temp.id('R3'), 'Matrix Sole Number', '2026-01-01', 'outdoor', 'recurve'),
  (pg_temp.id('R4'), 'Matrix Sole Numberless', '2026-01-01', 'outdoor', 'recurve');

insert into public.round_owners (round_id, user_id, shooter_number)
select pg_temp.id(v.round), pg_temp.id(v.usr), v.n
from (values ('R1', 'E', 1), ('R1', 'A', null), ('R2', 'E', 1), ('R2', 'A', null), ('R3', 'E', 1), ('R4', 'A', null)) as v(round, usr, n);

-- T1: E・A・M・N。T2: A・F。Fは以前Eと同じT1にいた想定で、今はT2だけに所属する。
insert into public.teams (id, name) values (pg_temp.id('T1'), 'Round Team'), (pg_temp.id('T2'), 'Other Admin Team');
insert into public.team_members (team_id, user_id, role)
select pg_temp.id(v.team), pg_temp.id(v.usr), v.role
from (values
  ('T1', 'E', 'admin'), ('T1', 'A', 'member'), ('T1', 'M', 'member'), ('T1', 'N', 'member'),
  ('T2', 'A', 'admin'), ('T2', 'F', 'member')
) as v(team, usr, role);

-- チームのRPCの対象。所属の更新日時は、変更の有無を見分けるために過去の値にする。
insert into public.teams (id, name) values
  (pg_temp.id('TG'), 'Target'), (pg_temp.id('TN'), 'No Code'), (pg_temp.id('TO'), 'Outside');
insert into public.team_members (team_id, user_id, role, updated_at)
select pg_temp.id(v.team), pg_temp.id(v.usr), v.role, '2026-01-01'
from (values
  ('TG', 'TR', 'admin'), ('TG', 'TR2', 'admin'), ('TG', 'TMB', 'member'), ('TG', 'TMB2', 'member'),
  ('TN', 'TR', 'admin'), ('TN', 'TMB', 'member'),
  ('TO', 'TOUT', 'admin')
) as v(team, usr, role);
insert into public.team_invites (team_id, code) values (pg_temp.id('TG'), 'MatrixCodeTarget');

insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type) values
  ('c0000000-0000-0000-0000-00000000f001', pg_temp.id('R1'), 'CREATED', pg_temp.id('E'), 'Matrix Outdoor', '2026-01-01', 'outdoor', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f002', pg_temp.id('R2'), 'CREATED', pg_temp.id('E'), 'Matrix Field', '2026-01-01', 'field', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f003', pg_temp.id('R3'), 'CREATED', pg_temp.id('E'), 'Matrix Sole Number', '2026-01-01', 'outdoor', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f004', pg_temp.id('R4'), 'CREATED', pg_temp.id('A'), 'Matrix Sole Numberless', '2026-01-01', 'outdoor', 'recurve');

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked) values
  (pg_temp.id('D1'), pg_temp.id('R1'), 'a', 70, 6, 6, pg_temp.id('F1'), true),
  (pg_temp.id('D2'), pg_temp.id('R1'), 'b', 50, 6, 6, pg_temp.id('F1'), true),
  (pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.id('F1'), false);

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id) values
  ('c0000000-0000-0000-0000-00000000f011', pg_temp.id('R1'), pg_temp.id('D1'), 'CREATED', pg_temp.id('E'), 'a', 70, true, 6, 6, pg_temp.id('F1')),
  ('c0000000-0000-0000-0000-00000000f012', pg_temp.id('R1'), pg_temp.id('D2'), 'CREATED', pg_temp.id('E'), 'b', 50, true, 6, 6, pg_temp.id('F1')),
  ('c0000000-0000-0000-0000-00000000f013', pg_temp.id('R2'), pg_temp.id('D3'), 'CREATED', pg_temp.id('E'), 'a', null, false, 6, 6, pg_temp.id('F1'));

insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values
  (pg_temp.id('R1'), pg_temp.id('D2'), 1, 1, 1, 'X', 10),
  (pg_temp.id('R1'), pg_temp.id('D2'), 1, 2, 1, '9', 9),
  (pg_temp.id('R2'), pg_temp.id('D3'), 1, 1, 1, '9', 9);

insert into public.shot_events (event_id, round_id, distance_id, type, author_id, end_number, shot_number, shooter_number, score_str, score_int, set_fields) values
  ('c0000000-0000-0000-0000-00000000f021', pg_temp.id('R1'), pg_temp.id('D2'), 'RECORDED', pg_temp.id('E'), 1, 1, 1, 'X', 10, array['score', 'shooter_number']),
  ('c0000000-0000-0000-0000-00000000f022', pg_temp.id('R1'), pg_temp.id('D2'), 'RECORDED', pg_temp.id('E'), 1, 2, 1, '9', 9, array['score', 'shooter_number']),
  ('c0000000-0000-0000-0000-00000000f023', pg_temp.id('R2'), pg_temp.id('D3'), 'RECORDED', pg_temp.id('E'), 1, 1, 1, '9', 9, array['score', 'shooter_number']);

-- 近射のラウンドと小計入力の距離。
insert into public.rounds (id, name, date, format, bow_type, mode, arrow_count) values
  (pg_temp.id('RB'), 'Matrix Blank Bale', '2026-01-01', 'outdoor', 'recurve', 'blank_bale', 0);
insert into public.round_owners (round_id, user_id, shooter_number) values (pg_temp.id('RB'), pg_temp.id('E'), 1);
insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type, mode, arrow_count) values
  ('c0000000-0000-0000-0000-00000000f005', pg_temp.id('RB'), 'CREATED', pg_temp.id('E'), 'Matrix Blank Bale', '2026-01-01', 'outdoor', 'recurve', 'blank_bale', 0);

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, mode, total) values
  (pg_temp.id('DT'), pg_temp.id('R1'), 'c', 60, 6, 6, pg_temp.id('F1'), true, 'total', 300),
  (pg_temp.id('DU'), pg_temp.id('R1'), 'd', 40, 6, 6, pg_temp.id('F1'), true, 'total', null),
  (pg_temp.id('DF'), pg_temp.id('R2'), 'b', 50, 12, 3, pg_temp.id('F10'), true, 'total', null);

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode) values
  ('c0000000-0000-0000-0000-00000000f014', pg_temp.id('R1'), pg_temp.id('DT'), 'CREATED', pg_temp.id('E'), 'c', 60, true, 6, 6, pg_temp.id('F1'), 'total'),
  ('c0000000-0000-0000-0000-00000000f015', pg_temp.id('R1'), pg_temp.id('DU'), 'CREATED', pg_temp.id('E'), 'd', 40, true, 6, 6, pg_temp.id('F1'), 'total'),
  ('c0000000-0000-0000-0000-00000000f016', pg_temp.id('R2'), pg_temp.id('DF'), 'CREATED', pg_temp.id('E'), 'b', 50, true, 12, 3, pg_temp.id('F10'), 'total');
insert into public.distance_events (event_id, round_id, distance_id, type, author_id, total, set_fields) values
  ('c0000000-0000-0000-0000-00000000f017', pg_temp.id('R1'), pg_temp.id('DT'), 'UPDATED', pg_temp.id('E'), 300, array['total']);

-- ============================================================
-- 共通ヘルパー
-- ============================================================

create temp table rpc_actor (actor text primary key, alias text not null references rpc_id);
insert into rpc_actor (actor, alias) values
  ('number_owner', 'E'), ('numberless_owner', 'A'), ('reader', 'N'), ('numberless_teammate', 'F'),
  ('team_admin', 'TR'), ('team_member', 'TMB'), ('outsider', 'TOUT'), ('nameless', 'TNN');

-- 別名 '@R1' を実際のuuidへ置き換える。長い別名から置換し、'@EV1' が '@E' に誤って一致しないようにする。
create function pg_temp.resolve(p_text text) returns text
language plpgsql stable
as $$
declare
  v_text text := p_text;
  v_row record;
begin
  for v_row in select alias, id from rpc_id order by length(alias) desc loop
    v_text := replace(v_text, '@' || v_row.alias, v_row.id::text);
  end loop;
  return v_text;
end;
$$;

-- RPCごとの有効な既定の引数。element は配列引数の要素の既定値で、q() が上書きの各要素へ重ねる。
create temp table rpc_default (fn text primary key, args jsonb not null, element jsonb not null default '{}');
insert into rpc_default (fn, args, element) values
  ('create_round',
    '{"p_round_event_id":"@EV1","p_id":"@RN","p_name":"Matrix New Round","p_date":"2026-01-01","p_format":"outdoor","p_bow_type":"recurve","p_distances":[{}]}',
    '{"p_distances":{"distance_event_id":"@DEV","id":"@DN","position_key":"a","distance":70,"is_marked":true,"total_ends":6,"arrows_per_end":6,"target_face_id":"@F1"}}'),
  ('update_round',
    '{"p_round_event_id":"@EV1","p_round_id":"@R1","p_changes":{"name":"Renamed Round","date":"2026-02-02","format":"indoor","bow_type":"compound"}}',
    '{}'),
  ('create_distance',
    '{"p_distance_event_id":"@EV1","p_id":"@DN","p_round_id":"@R1","p_position_key":"c","p_distance":30,"p_total_ends":4,"p_arrows_per_end":3,"p_target_face_id":"@F2","p_is_marked":true}',
    '{}'),
  ('update_distance',
    '{"p_distance_event_id":"@EV1","p_distance_id":"@D1","p_changes":{"distance":55,"config":{"total_ends":3,"arrows_per_end":3,"target_face_id":"@F2"}}}',
    '{}'),
  ('disable_round', '{"p_round_event_id":"@EV1","p_round_id":"@R1"}', '{}'),
  ('disable_distance', '{"p_distance_event_id":"@EV1","p_distance_id":"@D1"}', '{}'),
  ('record_shots',
    '{"p_shots":[{}]}',
    '{"p_shots":{"shot_event_id":"@EV1","distance_id":"@D1","end_number":1,"shot_number":1,"score_str":"9","score_int":9,"shooter_number":1}}'),
  ('clear_shots',
    '{"p_shots":[{}]}',
    '{"p_shots":{"shot_event_id":"@EV1","distance_id":"@D2","end_number":1,"shot_number":1}}'),
  ('leave_round', '{"p_round_id":"@R1"}', '{}'),
  ('split_round', '{"p_round_id":"@R1"}', '{}'),
  ('set_round_owner_number', '{"p_round_id":"@R1","p_user_id":"@A","p_shooter_number":2}', '{}'),
  ('create_team', '{"p_name":"Matrix New Team"}', '{}'),
  ('rename_team', '{"p_team_id":"@TG","p_name":"Renamed Team"}', '{}'),
  ('delete_team', '{"p_team_id":"@TG"}', '{}'),
  ('issue_team_invite_code', '{"p_team_id":"@TN","p_valid_seconds":3600}', '{}'),
  ('delete_team_invite_code', '{"p_team_id":"@TG"}', '{}'),
  ('join_team', '{"p_invite_code":"MatrixCodeTarget"}', '{}'),
  ('remove_team_member', '{"p_team_id":"@TG","p_user_id":"@TMB2"}', '{}'),
  ('set_team_member_role', '{"p_team_id":"@TG","p_user_id":"@TMB","p_role":"admin"}', '{}'),
  ('save_round_as_preset',
    '{"p_name":"Matrix Preset","p_format":"field","p_bow_type":"compound","p_distances":[{},{"position_key":"b","distance":null,"is_marked":false,"total_ends":4}]}',
    '{"p_distances":{"position_key":"a","distance":50,"is_marked":true,"total_ends":6,"arrows_per_end":6,"target_face_id":"@F1"}}');

-- RPCの呼び出しSQLを組み立てる。p_over で既定の引数を上書きし、配列引数は要素ごとに既定の要素へ重ねる。
-- 値のnullは、必須項目の欠落としてNULLのまま渡す。
create function pg_temp.q(p_fn text, p_over jsonb default '{}') returns text
language plpgsql stable
as $$
declare
  v_def rpc_default;
  v_args jsonb;
  v_key text;
  v_val jsonb;
begin
  select * into strict v_def from rpc_default where fn = p_fn;
  v_args := v_def.args;
  v_args := v_args || p_over;
  for v_key, v_val in select * from jsonb_each(v_def.element) loop
    -- 配列でない上書き(契約の不一致の変異)は、重ねずそのまま渡す。
    continue when jsonb_typeof(v_args -> v_key) is distinct from 'array';
    v_args := v_args || jsonb_build_object(v_key, (
      select coalesce(jsonb_agg(v_val || e order by o), '[]')
      from jsonb_array_elements(v_args -> v_key) with ordinality as t(e, o)
    ));
  end loop;
  return pg_temp.resolve((
    select format('select %s(%s)', p_fn, string_agg(format('%s => %L', a.key, a.value), ', ' order by a.key))
    from jsonb_each_text(v_args) as a
  ));
end;
$$;

-- 状態の測定。呼び出し後の接続ロール（RLS対象外）で、イベントログと射影を読む。
create function pg_temp.st_round(p_alias text) returns text
language sql stable
as $$
  select coalesce((
    select format('events=%s name=%s date=%s format=%s bow=%s mode=%s arrow_count=%s disabled=%s',
      (select count(*) from round_events where round_id = r.id),
      r.name, r.date, r.format, r.bow_type, r.mode, coalesce(r.arrow_count::text, '-'), (r.disabled_at is not null)::text)
    from rounds r where r.id = pg_temp.id(p_alias)
  ), 'round=absent')
$$;

create function pg_temp.st_distance(p_alias text) returns text
language sql stable
as $$
  select coalesce((
    select format('events=%s distance=%s ends=%s arrows=%s face=%s marked=%s mode=%s total=%s disabled=%s',
      (select count(*) from distance_events where distance_id = d.id),
      coalesce(d.distance::text, '-'), d.total_ends, d.arrows_per_end, right(d.target_face_id::text, 4),
      d.is_marked::text, d.mode, coalesce(d.total::text, '-'), (d.disabled_at is not null)::text)
    from distances d where d.id = pg_temp.id(p_alias)
  ), 'distance=absent')
$$;

-- 作成系RPCは、対象が存在しない状態も件数として表す。
create function pg_temp.st_new_distance(p_alias text) returns text
language sql stable
as $$
  select format('distances=%s distance_events=%s position=%s distance=%s ends=%s arrows=%s face=%s marked=%s mode=%s total=%s',
    count(d.id),
    (select count(*) from distance_events where distance_id = pg_temp.id(p_alias)),
    coalesce(max(d.position_key), '-'), coalesce(max(d.distance)::text, '-'),
    coalesce(max(d.total_ends)::text, '-'), coalesce(max(d.arrows_per_end)::text, '-'),
    coalesce(right(max(d.target_face_id::text), 4), '-'), coalesce(bool_or(d.is_marked)::text, '-'),
    coalesce(max(d.mode), '-'), coalesce(max(d.total)::text, '-'))
  from distances d where d.id = pg_temp.id(p_alias)
$$;

-- RPCの戻り値の要約。配列は要素ごとの理由（効いた要素はapplied）と、要素が持てば{効いた項目}と!効かなかった項目:理由を表す。
-- オブジェクトは効いたか、効いた項目、効かなかった項目と理由を表す。効かなかった項目は、返す順が契約でないため項目の名前順に並べる。
create function pg_temp.res(p_returned text) returns text
language sql stable
as $$
  select case
    when p_returned is null then 'ret=-'
    when jsonb_typeof(p_returned::jsonb) = 'array' then
      'ret=[' || coalesce((
        select string_agg(
          coalesce(e ->> 'reason', case when (e ->> 'applied')::boolean then 'applied' else 'none' end)
            || coalesce('{' || (select string_agg(f, ',') from jsonb_array_elements_text(case when jsonb_typeof(e -> 'applied_fields') = 'array' then e -> 'applied_fields' else '[]' end) f) || '}', '')
            || coalesce('!' || (select string_agg((r ->> 'field') || ':' || (r ->> 'reason'), ',' order by r ->> 'field') from jsonb_array_elements(case when jsonb_typeof(e -> 'rejected_fields') = 'array' then e -> 'rejected_fields' else '[]' end) r), ''),
          ',' order by o)
        from jsonb_array_elements(p_returned::jsonb) with ordinality as t(e, o)
      ), '') || ']'
    else
      'ret=' || coalesce(p_returned::jsonb ->> 'reason', case when (p_returned::jsonb ->> 'applied')::boolean then 'applied' else 'none' end)
        || coalesce(' fields=' || (select string_agg(f, ',') from jsonb_array_elements_text(case when jsonb_typeof(p_returned::jsonb -> 'applied_fields') = 'array' then p_returned::jsonb -> 'applied_fields' else '[]' end) f), '')
        || coalesce(' rejected=' || (select string_agg((r ->> 'field') || ':' || (r ->> 'reason'), ',' order by r ->> 'field') from jsonb_array_elements(p_returned::jsonb -> 'rejected_fields') r), '')
  end
$$;

-- p_returned はRPCの戻り値。create_roundは、他の書き込みRPCと同じ形で判定結果を返す。
-- ラウンドは 名前/実施日/種別/弓種/種類/射数、距離は 位置:距離:Marked:エンド数x射数/エンド:的の末尾4桁:IDの末尾2桁:入力方式:小計 で表し、クライアント生成のIDが保存されることも見る。
create function pg_temp.st_create_round(p_returned text) returns text
language sql stable
as $$
  select format('%s round=[%s] rounds=%s round_events=%s owners=%s owner_events=[%s] distances=%s distance_events=%s list=[%s]',
    pg_temp.res(p_returned),
    coalesce((select format('%s/%s/%s/%s/%s/%s', name, date, format, bow_type, mode, coalesce(arrow_count::text, '-')) from rounds where id = pg_temp.id('RN')), '-'),
    (select count(*) from rounds where id = pg_temp.id('RN')),
    (select count(*) from round_events where round_id = pg_temp.id('RN')),
    (select count(*) from round_owners u
      where u.round_id = pg_temp.id('RN') and u.user_id = pg_temp.id('E') and u.shooter_number = 1),
    coalesce((
      select string_agg(
        format('%s/%s/%s/%s', h.type, (select alias from rpc_id where id = h.user_id), coalesce(h.shooter_number::text, '-'),
          (select alias from rpc_id where id = h.author_id)),
        ' ' order by h.seq)
      from round_owner_events h where h.round_id = pg_temp.id('RN')
    ), ''),
    (select count(*) from distances where round_id = pg_temp.id('RN')),
    (select count(*) from distance_events where round_id = pg_temp.id('RN')),
    coalesce((
      select string_agg(
        format('%s:%s:%s:%sx%s:%s:%s:%s:%s', position_key, coalesce(distance::text, '-'), is_marked::text,
          total_ends, arrows_per_end, right(target_face_id::text, 4), right(id::text, 2), mode, coalesce(total::text, '-')),
        ' ' order by position_key, id)
      from distances where round_id = pg_temp.id('RN')
    ), ''))
$$;

-- 矢は エンド#マスの番号:点数/s射手番号 で表し、着弾位置のある矢だけ @x,y を付ける。
create function pg_temp.st_shots(p_alias text) returns text
language sql stable
as $$
  select format('events=%s shots=[%s]',
    (select count(*) from shot_events where distance_id = pg_temp.id(p_alias)),
    coalesce((
      select string_agg(
        format('%s#%s:%s/s%s', s.end_number, s.shot_number, s.score_str, s.shooter_number)
          || case when s.x is not null or s.y is not null then format('@%s,%s', s.x, s.y) else '' end,
        ' ' order by s.end_number, s.shot_number)
      from shots s
      where s.distance_id = pg_temp.id(p_alias)
    ), ''))
$$;

-- 利用者の別名。利用者が無いときは - にする。
create function pg_temp.alias_of(p_id uuid) returns text
language sql stable
as $$ select coalesce((select alias from rpc_id where id = p_id), '-') $$;

-- 所有者(利用者:番号)、ラウンドの変更履歴の件数、所有者の変更履歴(種類/対象/番号/操作者を記録した順)。
create function pg_temp.st_members(p_alias text) returns text
language sql stable
as $$
  select format('owners=[%s] events=%s changes=[%s]',
    coalesce((select string_agg(pg_temp.alias_of(user_id) || ':' || coalesce(shooter_number::text, '-'), ' ' order by pg_temp.alias_of(user_id))
      from round_owners where round_id = pg_temp.id(p_alias)), ''),
    (select count(*) from round_events where round_id = pg_temp.id(p_alias)),
    coalesce((
      select string_agg(format('%s/%s/%s/%s', type, pg_temp.alias_of(user_id), coalesce(shooter_number::text, '-'), pg_temp.alias_of(author_id)), ' ' order by seq)
      from round_owner_events where round_id = pg_temp.id(p_alias)
    ), ''))
$$;

-- 分離の元のラウンド、戻り値の新しいラウンドの所有者と所有者の変更履歴、増えたラウンドの件数。拒否された呼び出しは、戻り値が無く新しいラウンドの欄が空になる。
create temp table rpc_rounds_before as select count(*) as n from public.rounds;

create function pg_temp.st_split(p_returned text) returns text
language sql stable
as $$
  select format('%s new_owners=[%s] new_changes=[%s] rounds_added=%s',
    pg_temp.st_members('R1'),
    coalesce((select string_agg(pg_temp.alias_of(user_id) || ':' || coalesce(shooter_number::text, '-'), ' ' order by pg_temp.alias_of(user_id))
      from round_owners where round_id = p_returned::uuid), ''),
    coalesce((
      select string_agg(format('%s/%s/%s/%s', type, pg_temp.alias_of(user_id), coalesce(shooter_number::text, '-'), pg_temp.alias_of(author_id)), ' ' order by seq)
      from round_owner_events where round_id = p_returned::uuid
    ), ''),
    (select count(*) from rounds) - (select n from rpc_rounds_before))
$$;

-- 追加を取り消せる所有者の戻り値を、別名の順に表す。
create function pg_temp.ids(p_returned text) returns text
language sql stable
as $$ select 'ids=[' || coalesce((select string_agg(pg_temp.alias_of(i), ' ' order by pg_temp.alias_of(i)) from unnest(p_returned::uuid[]) as i), '') || ']' $$;

-- R1へ、指定した利用者が指定した時間だけ前に追加した所有者を作る準備。
create function pg_temp.added_by(p_target text, p_author text, p_ago interval default '0') returns void
language sql security definer
as $$
  insert into public.round_owners (round_id, user_id) values (pg_temp.id('R1'), pg_temp.id(p_target));
  insert into public.round_owner_events (round_id, user_id, author_id, type, created_at)
  values (pg_temp.id('R1'), pg_temp.id(p_target), pg_temp.id(p_author), 'ADDED', clock_timestamp() - p_ago);
$$;

-- ラウンドの削除の準備として、呼び出し元以外の所有者を除く。
create function pg_temp.sole_owner(p_alias text) returns void
language sql security definer
as $$ delete from public.round_owners where round_id = pg_temp.id(p_alias) and user_id <> auth.uid() $$;

-- チームの名前、所属(利用者:役割@更新の有無)、招待コード(original: 準備した値のまま、new: 別の値、none: 無い)。
create function pg_temp.st_team(p_alias text) returns text
language sql stable
as $$
  select format('name=%s members=[%s] code=%s',
    coalesce((select name from teams where id = pg_temp.id(p_alias)), '-'),
    coalesce((
      select string_agg(format('%s:%s@%s', pg_temp.alias_of(user_id), role,
        case when updated_at = '2026-01-01' then 'old' else 'new' end), ' ' order by pg_temp.alias_of(user_id))
      from team_members where team_id = pg_temp.id(p_alias)
    ), ''),
    coalesce((select case when code = 'MatrixCodeTarget' then 'original' else 'new' end from team_invites where team_id = pg_temp.id(p_alias)), 'none'))
$$;

-- 作る操作が足したチームと、その所属。
create function pg_temp.st_new_team() returns text
language sql stable
as $$
  select format('new_teams=%s members=[%s]', count(distinct t.id),
    coalesce(string_agg(format('%s:%s', pg_temp.alias_of(m.user_id), m.role), ' ' order by pg_temp.alias_of(m.user_id)), ''))
  from teams t left join team_members m on m.team_id = t.id
  where t.name = 'Matrix New Team'
$$;


-- プリセットは名前で特定する。ラウンドと紐付かないため、所有者と内容だけを見る。
-- 距離は 位置:距離:Marked:エンド数x射数/エンド:的の末尾4桁 で表す。同じ内容の重複保存は、件数と行数で区別する。
create function pg_temp.st_preset(p_name text) returns text
language sql stable
as $$
  select format('presets=%s owner=%s format=%s bow=%s distance_rows=%s distances=[%s]',
    count(p.id),
    coalesce(string_agg(distinct a.actor, ','), '-'),
    coalesce(min(p.format), '-'), coalesce(min(p.bow_type), '-'),
    (select count(*) from preset_distances pd join preset_rounds pr on pr.id = pd.preset_id where pr.name = p_name),
    coalesce((
      select string_agg(distinct format('%s:%s:%s:%sx%s:%s', pd.position_key, coalesce(pd.distance::text, '-'), pd.is_marked::text,
          pd.total_ends, pd.arrows_per_end, right(pd.target_face_id::text, 4)),
        ' ' order by format('%s:%s:%s:%sx%s:%s', pd.position_key, coalesce(pd.distance::text, '-'), pd.is_marked::text,
          pd.total_ends, pd.arrows_per_end, right(pd.target_face_id::text, 4)))
      from preset_distances pd join preset_rounds pr on pr.id = pd.preset_id where pr.name = p_name
    ), ''))
  from preset_rounds p
  left join rpc_actor a on pg_temp.id(a.alias) = p.owner_id
  where p.name = p_name
$$;

-- 1ケースを指定アクターで実行し、'ok' か 'error:<メッセージ>' に正規化して、呼び出し後の状態と共に返す。
-- p_setup は事前状態を作る呼び出しで、同じアクターで実行する。p_repeat回呼ぶと同じ呼び出しの再送になる。
-- 状態を測るp_probeには、最後の呼び出しの戻り値を $1 で渡す。
-- 成功時も意図的な例外で巻き戻すため、ケースの副作用はfixtureに残らない。
create function pg_temp.rpc_run(
  p_actor text, p_setup text, p_call text, p_repeat int, p_probe text,
  out result text, out state text
)
language plpgsql
as $$
declare
  v_uid uuid;
  v_returned text;
  v_i int;
begin
  select pg_temp.id(alias) into strict v_uid from rpc_actor where actor = p_actor;
  begin
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    set local role authenticated;
    if p_setup is not null then
      execute p_setup;
    end if;
    for v_i in 1..p_repeat loop
      execute p_call into v_returned;
    end loop;
    reset role;
    execute p_probe into state using v_returned;
    result := 'ok';
    raise exception using errcode = 'ZZ001', message = 'rollback';
  exception
    when sqlstate 'ZZ001' then
      return;
    when others then
      result := 'error:[' || sqlstate || ']' || case when sqlerrm ~ '^[a-z0-9_]+$' then sqlerrm else '' end;
      execute p_probe into state using null::text;
      return;
  end;
end;
$$;

-- ============================================================
-- 呼び出し表: RPC × 観点 × 変種
-- ============================================================
-- 変種は、同じ観点の中で入力や対象の状態が異なるケース。同じ呼び出しを、期待値表のアクターごとに実行する。

create temp table rpc_call (
  rpc text, aspect text check (aspect in ('success', 'unauthorized', 'conflict', 'invalid', 'idempotent')), variant text,
  setup text, call text not null, repeat int not null default 1, probe text not null,
  primary key (rpc, aspect, variant)
);

insert into rpc_call (rpc, aspect, variant, setup, call, repeat, probe) values
  -- create_round
  ('create_round', 'success', 'default', null, pg_temp.q('create_round'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'field_unmarked', null, pg_temp.q('create_round', '{"p_format":"field","p_distances":[{"is_marked":false,"distance":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'empty_distances', null, pg_temp.q('create_round', '{"p_distances":[]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'multi_distances', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","distance_event_id":"@DEV2","position_key":"b","distance":50}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'name_50_chars', null, pg_temp.q('create_round', jsonb_build_object('p_name', repeat('a', 50))), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'at_limit', null, pg_temp.q('create_round', '{"p_distances":[{"distance":100,"total_ends":60,"arrows_per_end":12}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_is_marked', null, pg_temp.q('create_round', '{"p_distances":[{"is_marked":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'unmarked_in_outdoor', null, pg_temp.q('create_round', '{"p_distances":[{"is_marked":false,"distance":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_format', null, pg_temp.q('create_round', '{"p_format":"invalid"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_bow_type', null, pg_temp.q('create_round', '{"p_bow_type":"invalid"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'name_51_chars', null, pg_temp.q('create_round', jsonb_build_object('p_name', repeat('a', 51))), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_name', null, pg_temp.q('create_round', '{"p_name":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_date', null, pg_temp.q('create_round', '{"p_date":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_format', null, pg_temp.q('create_round', '{"p_format":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_bow_type', null, pg_temp.q('create_round', '{"p_bow_type":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_target_face', null, pg_temp.q('create_round', '{"p_distances":[{"target_face_id":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_position_key', null, pg_temp.q('create_round', '{"p_distances":[{"position_key":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'marked_without_distance', null, pg_temp.q('create_round', '{"p_distances":[{"distance":null}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'total_ends_zero', null, pg_temp.q('create_round', '{"p_distances":[{"total_ends":0}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'unknown_target_face', null, pg_temp.q('create_round', '{"p_distances":[{"target_face_id":"@UNKNOWN"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'existing_round_id', null, pg_temp.q('create_round', '{"p_id":"@R1"}'), 1, $$select pg_temp.st_round('R1')$$),
  ('create_round', 'invalid', 'existing_distance_id', null, pg_temp.q('create_round', '{"p_distances":[{"id":"@D1"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'existing_distance_event_id', null, pg_temp.q('create_round', '{"p_distances":[{"distance_event_id":"c0000000-0000-0000-0000-00000000f011"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'unauthorized', 'replay_of_others_event', null, pg_temp.q('create_round', '{"p_round_event_id":"c0000000-0000-0000-0000-00000000f001"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'event_id_of_update', pg_temp.q('update_round', '{"p_round_event_id":"@EV2","p_round_id":"@R1","p_changes":{"name":"Renamed"}}'), pg_temp.q('create_round', '{"p_round_event_id":"@EV2"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'duplicate_position_key', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","distance_event_id":"@DEV2"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'distances_not_array', null, pg_temp.q('create_round', '{"p_distances":{"a":1}}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_distance_id', null, pg_temp.q('create_round', '{"p_distances":[{"id":"not-a-uuid"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_id', null, pg_temp.q('create_round', '{"p_id":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_distance_event_id', null, pg_temp.q('create_round', '{"p_distances":[{"distance_event_id":"not-a-uuid"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'fractional_total_ends', null, pg_temp.q('create_round', '{"p_distances":[{"total_ends":1.5}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'distance_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"distance":101}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'total_ends_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"total_ends":61}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'arrows_per_end_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"arrows_per_end":13}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'second_distance_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","distance_event_id":"@DEV2","position_key":"b","distance":101}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'idempotent', 'replay', null, pg_temp.q('create_round'), 2, 'select pg_temp.st_create_round($1)'),

  -- update_round
  ('update_round', 'success', 'default', null, pg_temp.q('update_round'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'status', null, pg_temp.q('update_round', '{"p_changes":{"status":"completed"}}'), 1, $$select pg_temp.st_round('R1') || ' status=' || (select status from rounds where id = pg_temp.id('R1')) || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'name_only', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"name":"Only Name"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'field_with_unmarked', null, pg_temp.q('update_round', '{"p_round_id":"@R2","p_round_event_id":"@EV1","p_changes":{"name":"Field Renamed","format":"field","bow_type":"barebow"}}'), 1, $$select pg_temp.st_round('R2') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'unmarked_resolved', pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV2","p_changes":{"distance":60}}') || '; ' || pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV3","p_changes":{"is_marked":true}}'), pg_temp.q('update_round', '{"p_round_id":"@R2","p_round_event_id":"@EV1","p_changes":{"name":"Outdoor Renamed","format":"outdoor","bow_type":"recurve"}}'), 1, $$select pg_temp.st_round('R2') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'partial_invariant', null, pg_temp.q('update_round', '{"p_round_id":"@R2","p_round_event_id":"@EV1","p_changes":{"name":"Partly Renamed","format":"outdoor"}}'), 1, $$select pg_temp.st_round('R2') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'unauthorized', 'default', null, pg_temp.q('update_round'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'unmarked_remains', null, pg_temp.q('update_round', '{"p_round_id":"@R2","p_round_event_id":"@EV1","p_changes":{"format":"outdoor"}}'), 1, $$select pg_temp.st_round('R2') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('update_round'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'unknown_round', null, pg_temp.q('update_round', '{"p_round_id":"@UNKNOWN","p_round_event_id":"@EV1","p_changes":{"name":"x"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'invalid_format', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"format":"invalid"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'invalid_bow_type', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"bow_type":"invalid"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'name_51_chars', null, pg_temp.q('update_round', jsonb_build_object('p_changes', jsonb_build_object('name', repeat('a', 51)))), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'missing_name', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"name":null}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'missing_date', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"date":null}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'missing_format', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"format":null}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'missing_bow_type', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"bow_type":null}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'invalid_date', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"date":"2026-02-30"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'unknown_key', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"unknown":1}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'empty_changes', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'unknown_status', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"status":"done"}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'missing_status', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"status":null}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'idempotent', 'replay', null, pg_temp.q('update_round'), 2, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'idempotent', 'replay_partial', null, pg_temp.q('update_round', '{"p_round_id":"@R2","p_round_event_id":"@EV1","p_changes":{"name":"Partly Renamed","format":"outdoor"}}'), 2, $$select pg_temp.st_round('R2') || ' ' || pg_temp.res($1)$$),

  -- create_distance
  ('create_distance', 'success', 'default', null, pg_temp.q('create_distance'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'success', 'unmarked_in_field', null, pg_temp.q('create_distance', '{"p_round_id":"@R2","p_distance":null,"p_is_marked":false}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'success', 'at_limit', null, pg_temp.q('create_distance', '{"p_distance":100,"p_total_ends":60,"p_arrows_per_end":12}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'unauthorized', 'default', null, pg_temp.q('create_distance'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'unauthorized', 'over_limit', null, pg_temp.q('create_distance', '{"p_distance":101}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'unmarked_in_outdoor', null, pg_temp.q('create_distance', '{"p_distance":null,"p_is_marked":false}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('create_distance'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'unknown_round', null, pg_temp.q('create_distance', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'missing_is_marked', null, pg_temp.q('create_distance', '{"p_is_marked":null}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'missing_target_face', null, pg_temp.q('create_distance', '{"p_target_face_id":null}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'missing_position_key', null, pg_temp.q('create_distance', '{"p_position_key":null}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'marked_without_distance', null, pg_temp.q('create_distance', '{"p_distance":null}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'total_ends_zero', null, pg_temp.q('create_distance', '{"p_total_ends":0}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'distance_over_limit', null, pg_temp.q('create_distance', '{"p_distance":101}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'total_ends_over_limit', null, pg_temp.q('create_distance', '{"p_total_ends":61}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'arrows_per_end_over_limit', null, pg_temp.q('create_distance', '{"p_arrows_per_end":13}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'unknown_target_face', null, pg_temp.q('create_distance', '{"p_target_face_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'existing_distance_id', null, pg_temp.q('create_distance', '{"p_id":"@D1"}'), 1, $$select pg_temp.st_new_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'success', 'duplicate_position_key', null, pg_temp.q('create_distance', '{"p_position_key":"a"}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'idempotent', 'replay', null, pg_temp.q('create_distance'), 2, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),

  -- update_distance
  ('update_distance', 'success', 'default', null, pg_temp.q('update_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'distance_only', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":40}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'config_only', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":3,"arrows_per_end":3,"target_face_id":"@F2"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'field_marked_to_unmarked', pg_temp.q('create_distance', '{"p_round_id":"@R2","p_id":"@DN"}'), pg_temp.q('update_distance', '{"p_distance_id":"@DN","p_distance_event_id":"@EV2","p_changes":{"is_marked":false,"distance":null}}'), 1, $$select pg_temp.st_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'with_shots_distance_only', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"distance":40}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'with_shots_config_fits', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":4,"arrows_per_end":6,"target_face_id":"@F2"}}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'with_shots_unmarked_to_marked', pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV1","p_changes":{"distance":60}}'), pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV2","p_changes":{"is_marked":true}}'), 1, $$select pg_temp.st_distance('D3') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'with_shots_unmarked_stays', null, pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV1","p_changes":{"distance":45,"is_marked":false}}'), 1, $$select pg_temp.st_distance('D3') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'marked_with_distance_same_save', null, pg_temp.q('update_distance', '{"p_distance_id":"@D3","p_distance_event_id":"@EV1","p_changes":{"is_marked":true,"distance":60}}'), 1, $$select pg_temp.st_distance('D3') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'partial_config_unfit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"distance":45,"config":{"total_ends":6,"arrows_per_end":1,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'at_limit_config', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":60,"arrows_per_end":12,"target_face_id":"@F2"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'at_limit_distance', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":100}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'unauthorized', 'default', null, pg_temp.q('update_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'unauthorized', 'over_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":101}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'unmarked_in_outdoor', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"is_marked":false}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'marked_distance_cleared', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":null}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'with_shots_arrows_unfit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":6,"arrows_per_end":1,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'with_shots_ends_unfit', pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@D2","shot_event_id":"@EV3","end_number":2,"shot_number":1,"score_str":"9","score_int":9}]}'), pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":1,"arrows_per_end":1,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'distance_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2"}'), pg_temp.q('update_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'unknown_distance', null, pg_temp.q('update_distance', '{"p_distance_id":"@UNKNOWN","p_distance_event_id":"@EV1","p_changes":{"distance":40}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'missing_is_marked', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"is_marked":null}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'marked_with_unset_distance', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"is_marked":true,"distance":null}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'config_missing_target_face', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":3,"arrows_per_end":3}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'config_target_face_null', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":3,"arrows_per_end":3,"target_face_id":null}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_ends_zero', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":0,"arrows_per_end":3,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'unknown_target_face', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":3,"arrows_per_end":3,"target_face_id":"@UNKNOWN"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'distance_zero', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":0}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'distance_over_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"distance":101}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'config_total_ends_over_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":61,"arrows_per_end":3,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'config_arrows_per_end_over_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":3,"arrows_per_end":13,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'unknown_key', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"unknown":1}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'empty_changes', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'idempotent', 'replay', null, pg_temp.q('update_distance'), 2, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'idempotent', 'replay_partial', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"distance":45,"config":{"total_ends":6,"arrows_per_end":1,"target_face_id":"@F1"}}}'), 2, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.res($1)$$),

  -- disable_round
  ('disable_round', 'success', 'sole_number_owner', null, pg_temp.q('disable_round', '{"p_round_id":"@R3"}'), 1, $$select pg_temp.st_round('R3')$$),
  ('disable_round', 'success', 'sole_numberless_owner', null, pg_temp.q('disable_round', '{"p_round_id":"@R4"}'), 1, $$select pg_temp.st_round('R4')$$),
  ('disable_round', 'unauthorized', 'other_owners', null, pg_temp.q('disable_round'), 1, $$select pg_temp.st_round('R1')$$),
  ('disable_round', 'unauthorized', 'sole_owner', null, pg_temp.q('disable_round', '{"p_round_id":"@R3"}'), 1, $$select pg_temp.st_round('R3')$$),
  ('disable_round', 'invalid', 'unknown_round', null, pg_temp.q('disable_round', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_round('R3')$$),
  ('disable_round', 'idempotent', 'replay', null, pg_temp.q('disable_round', '{"p_round_id":"@R3"}'), 2, $$select pg_temp.st_round('R3')$$),
  ('disable_round', 'idempotent', 'already_disabled', pg_temp.q('disable_round', '{"p_round_event_id":"@EV2","p_round_id":"@R3"}'), pg_temp.q('disable_round', '{"p_round_id":"@R3"}'), 1, $$select pg_temp.st_round('R3')$$),

  -- disable_distance
  ('disable_distance', 'success', 'default', null, pg_temp.q('disable_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('disable_distance', 'unauthorized', 'default', null, pg_temp.q('disable_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('disable_distance', 'invalid', 'unknown_distance', null, pg_temp.q('disable_distance', '{"p_distance_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('disable_distance', 'idempotent', 'replay', null, pg_temp.q('disable_distance'), 2, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('disable_distance', 'idempotent', 'already_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2"}'), pg_temp.q('disable_distance'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),

  -- record_shots
  ('record_shots', 'success', 'single', null, pg_temp.q('record_shots'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'batch_overwrite_and_proxy', null, pg_temp.q('record_shots', '{"p_shots":[
      {"distance_id":"@D2"},
      {"distance_id":"@D2","shot_event_id":"@EV2","end_number":2,"score_str":"7","score_int":7},
      {"distance_id":"@D2","shot_event_id":"@EV3","end_number":2,"shot_number":2,"score_str":"5","score_int":5,"shooter_number":2}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'reassign_shooter', null, pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@D2","shooter_number":2}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'batch_partial_unfit', null, pg_temp.q('record_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","shot_number":2,"score_str":"Z","score_int":99}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'last_cell_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"end_number":6,"shot_number":6}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'same_cell_later_event_wins', null, pg_temp.q('record_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","score_str":"7","score_int":7}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'unauthorized', 'default', null, pg_temp.q('record_shots'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'success', 'unowned_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shooter_number":4}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'shooter_out_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"shooter_number":5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'batch_with_invalid_shooter', null, pg_temp.q('record_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","shot_number":2,"shooter_number":5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'unknown_distance', null, pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'end_out_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"end_number":7}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'score_not_on_target', null, pg_temp.q('record_shots', '{"p_shots":[{"score_str":"Z","score_int":99}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'shot_number_out_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":7}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'distance_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2"}'), pg_temp.q('record_shots'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_score_str', null, pg_temp.q('record_shots', '{"p_shots":[{"score_str":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_score_int', null, pg_temp.q('record_shots', '{"p_shots":[{"score_int":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_end_number', null, pg_temp.q('record_shots', '{"p_shots":[{"end_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_event_id', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_event_id":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'invalid_distance_id', null, pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"not-a-uuid"}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'shots_not_array', null, pg_temp.q('record_shots', '{"p_shots":{}}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'null_shooter', null, pg_temp.q('record_shots', '{"p_shots":[{"shooter_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'zero_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":0}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'negative_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":-1}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'fractional_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'idempotent', 'replay', null, pg_temp.q('record_shots'), 2, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  -- 着弾位置(rounds/shot-position)。x・yの項目の無い要素は、古い版の画面の記録である。
  ('record_shots', 'success', 'without_position_clears', pg_temp.q('record_shots', '{"p_shots":[{"shot_event_id":"@EV2","x":1.5,"y":-2.25}]}'), pg_temp.q('record_shots'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_x_only', null, pg_temp.q('record_shots', '{"p_shots":[{"x":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_y_only', null, pg_temp.q('record_shots', '{"p_shots":[{"y":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_not_number', null, pg_temp.q('record_shots', '{"p_shots":[{"x":"a","y":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_nan', null, pg_temp.q('record_shots', '{"p_shots":[{"x":"NaN","y":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_x_1000', null, pg_temp.q('record_shots', '{"p_shots":[{"x":1000,"y":0}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_y_minus_1000', null, pg_temp.q('record_shots', '{"p_shots":[{"x":0,"y":-1000}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'position_rounds_to_1000', null, pg_temp.q('record_shots', '{"p_shots":[{"x":999.995,"y":0}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),

  -- clear_shots
  ('clear_shots', 'success', 'single', null, pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'success', 'batch', null, pg_temp.q('clear_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","shot_number":2}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'unauthorized', 'default', null, pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'unknown_distance', null, pg_temp.q('clear_shots', '{"p_shots":[{"distance_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'empty_cell', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_number":5}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'distance_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2","p_distance_id":"@D2"}'), pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'same_cell_of_other_distance', null, pg_temp.q('clear_shots', '{"p_shots":[{"distance_id":"@D1"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_shot_number', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_number":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_end_number', null, pg_temp.q('clear_shots', '{"p_shots":[{"end_number":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_event_id', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_event_id":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'invalid_distance_id', null, pg_temp.q('clear_shots', '{"p_shots":[{"distance_id":"not-a-uuid"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'shots_not_array', null, pg_temp.q('clear_shots', '{"p_shots":{}}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'idempotent', 'replay', null, pg_temp.q('clear_shots'), 2, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),

  -- 所有者・番号のRPCとチームのRPC
  ('leave_round', 'success', 'default', null, pg_temp.q('leave_round'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'unauthorized', 'default', null, pg_temp.q('leave_round'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'invalid', 'unknown_round', null, pg_temp.q('leave_round', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('split_round', 'success', 'default', null, pg_temp.q('split_round'), 1, 'select pg_temp.st_split($1)'),
  ('split_round', 'unauthorized', 'default', null, pg_temp.q('split_round'), 1, 'select pg_temp.st_split($1)'),
  ('split_round', 'invalid', 'unknown_round', null, pg_temp.q('split_round', '{"p_round_id":"@UNKNOWN"}'), 1, 'select pg_temp.st_split($1)'),
  ('set_round_owner_number', 'success', 'default', null, pg_temp.q('set_round_owner_number'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'success', 'take_over', null, pg_temp.q('set_round_owner_number', '{"p_shooter_number":1}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'unauthorized', 'default', null, pg_temp.q('set_round_owner_number'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'invalid', 'unknown_round', null, pg_temp.q('set_round_owner_number', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('set_round_owner_number'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'invalid', 'not_owner', null, pg_temp.q('set_round_owner_number', '{"p_user_id":"@M"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('set_round_owner_number', 'idempotent', 'replay', null, pg_temp.q('set_round_owner_number'), 2, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('create_team', 'success', 'default', null, pg_temp.q('create_team'), 1, $$select pg_temp.st_new_team()$$),
  ('create_team', 'conflict', 'unnamed', null, pg_temp.q('create_team'), 1, $$select pg_temp.st_new_team()$$),
  ('join_team', 'success', 'default', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG') || ' ret=' || pg_temp.alias_of($1::uuid)$$),
  ('join_team', 'conflict', 'unnamed', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('join_team', 'idempotent', 'member', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG') || ' ret=' || pg_temp.alias_of($1::uuid)$$),
  ('join_team', 'conflict', 'unknown_code', null, pg_temp.q('join_team', '{"p_invite_code":"NoSuchInviteCode"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'success', 'default', null, pg_temp.q('rename_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'unauthorized', 'default', null, pg_temp.q('rename_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team', 'success', 'default', null, pg_temp.q('delete_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team', 'unauthorized', 'default', null, pg_temp.q('delete_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team_invite_code', 'success', 'default', null, pg_temp.q('delete_team_invite_code'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team_invite_code', 'unauthorized', 'default', null, pg_temp.q('delete_team_invite_code'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'success', 'default', null, pg_temp.q('set_team_member_role'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'unauthorized', 'default', null, pg_temp.q('set_team_member_role'), 1, $$select pg_temp.st_team('TG')$$),
  ('issue_team_invite_code', 'success', 'default', null, pg_temp.q('issue_team_invite_code'), 1, $$select pg_temp.st_team('TN') || ' returned=' || coalesce((select (code = (regexp_match($1, '^\((\w+),'))[1])::text from team_invites where team_id = pg_temp.id('TN')), '-')$$),
  ('issue_team_invite_code', 'unauthorized', 'default', null, pg_temp.q('issue_team_invite_code'), 1, $$select pg_temp.st_team('TN') || ' returned=' || coalesce((select (code = (regexp_match($1, '^\((\w+),'))[1])::text from team_invites where team_id = pg_temp.id('TN')), '-')$$),
  ('remove_team_member', 'success', 'default', null, pg_temp.q('remove_team_member'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'unauthorized', 'default', null, pg_temp.q('remove_team_member'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'success', 'self_admin', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TR"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'success', 'self_member', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TMB"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'unauthorized', 'self_outsider', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TOUT"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'owner_role', null, pg_temp.q('set_team_member_role', '{"p_role":"owner"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('issue_team_invite_code', 'invalid', 'code_exists', null, pg_temp.q('issue_team_invite_code', '{"p_team_id":"@TG"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'invalid', 'empty_name', null, pg_temp.q('rename_team', '{"p_name":""}'), 1, $$select pg_temp.st_team('TG')$$),

  -- save_round_as_preset
  ('save_round_as_preset', 'success', 'default', null, pg_temp.q('save_round_as_preset'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'success', 'name_50_chars', null, pg_temp.q('save_round_as_preset', jsonb_build_object('p_name', repeat('a', 50))), 1, $$select pg_temp.st_preset(repeat('a', 50))$$),
  ('save_round_as_preset', 'success', 'at_limit', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"distance":100,"total_ends":60,"arrows_per_end":12}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'name_51_chars', null, pg_temp.q('save_round_as_preset', jsonb_build_object('p_name', repeat('a', 51))), 1, $$select pg_temp.st_preset(repeat('a', 51))$$),
  ('save_round_as_preset', 'invalid', 'invalid_format', null, pg_temp.q('save_round_as_preset', '{"p_format":"invalid"}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'invalid_bow_type', null, pg_temp.q('save_round_as_preset', '{"p_bow_type":"invalid"}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_name', null, pg_temp.q('save_round_as_preset', '{"p_name":null}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_format', null, pg_temp.q('save_round_as_preset', '{"p_format":null}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_bow_type', null, pg_temp.q('save_round_as_preset', '{"p_bow_type":null}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_position_key', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"position_key":null}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_is_marked', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"is_marked":null}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'missing_target_face', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"target_face_id":null}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'marked_without_distance', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"distance":null}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'total_ends_zero', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"total_ends":0}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'distance_over_limit', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"distance":101}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'total_ends_over_limit', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"total_ends":61}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'arrows_per_end_over_limit', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"arrows_per_end":13}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'invalid', 'unknown_target_face', null, pg_temp.q('save_round_as_preset', '{"p_distances":[{"target_face_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_preset('Matrix Preset')$$),
  ('save_round_as_preset', 'idempotent', 'duplicate_save', null, pg_temp.q('save_round_as_preset'), 2, $$select pg_temp.st_preset('Matrix Preset')$$),

  -- 小計入力の距離と近射(rounds/aggregate-input)
  ('create_round', 'success', 'blank_bale', null, pg_temp.q('create_round', '{"p_mode":"blank_bale","p_distances":[]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'total_distance', null, pg_temp.q('create_round', '{"p_distances":[{"mode":"total"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'blank_bale_with_distance', null, pg_temp.q('create_round', '{"p_mode":"blank_bale"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_mode', null, pg_temp.q('create_round', '{"p_mode":"unknown"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_distance_mode', null, pg_temp.q('create_round', '{"p_distances":[{"mode":"unknown"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_distance', 'success', 'total_mode', null, pg_temp.q('create_distance', '{"p_mode":"total"}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('create_distance', 'invalid', 'into_blank_bale', null, pg_temp.q('create_distance', '{"p_round_id":"@RB"}'), 1, $$select pg_temp.st_new_distance('DN') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'arrow_count', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":10}}'), 1, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'success', 'arrow_count_at_limit', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":720}}'), 1, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'arrow_count_negative', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":-1}}'), 1, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'arrow_count_over_limit', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":721}}'), 1, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'arrow_count_fractional', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":1.5}}'), 1, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'invalid', 'arrow_count_on_target', null, pg_temp.q('update_round', '{"p_round_id":"@R1","p_round_event_id":"@EV1","p_changes":{"arrow_count":10}}'), 1, $$select pg_temp.st_round('R1') || ' ' || pg_temp.res($1)$$),
  ('update_round', 'idempotent', 'arrow_count_replay', null, pg_temp.q('update_round', '{"p_round_id":"@RB","p_round_event_id":"@EV1","p_changes":{"arrow_count":10}}'), 2, $$select pg_temp.st_round('RB') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'mode_to_total', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"mode":"total"}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'mode_back_to_shots', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"mode":"shots"}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'mode_to_total_with_shots', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"mode":"total"}}'), 1, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'mode_to_shots_with_total', null, pg_temp.q('update_distance', '{"p_distance_id":"@DT","p_distance_event_id":"@EV1","p_changes":{"mode":"shots"}}'), 1, $$select pg_temp.st_distance('DT') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'mode_same', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"mode":"shots"}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'idempotent', 'mode_replay', null, pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV1","p_changes":{"mode":"total"}}'), 2, $$select pg_temp.st_distance('D2') || ' ' || pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'total_at_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"total":360}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'total_zero', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"total":0}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_over_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"total":361}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'total_at_face_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@DF","p_distance_event_id":"@EV1","p_changes":{"total":216}}'), 1, $$select pg_temp.st_distance('DF') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_over_face_limit', null, pg_temp.q('update_distance', '{"p_distance_id":"@DF","p_distance_event_id":"@EV1","p_changes":{"total":217}}'), 1, $$select pg_temp.st_distance('DF') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_negative', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"total":-1}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_fractional', null, pg_temp.q('update_distance', '{"p_distance_id":"@DU","p_distance_event_id":"@EV1","p_changes":{"total":1.5}}'), 1, $$select pg_temp.st_distance('DU') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'total_on_shots', null, pg_temp.q('update_distance', '{"p_distance_id":"@D1","p_distance_event_id":"@EV1","p_changes":{"total":100}}'), 1, $$select pg_temp.st_distance('D1') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'success', 'config_within_total', null, pg_temp.q('update_distance', '{"p_distance_id":"@DT","p_distance_event_id":"@EV1","p_changes":{"config":{"total_ends":5,"arrows_per_end":6,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('DT') || ' ' || pg_temp.res($1)$$),
  ('update_distance', 'invalid', 'config_over_total', null, pg_temp.q('update_distance', '{"p_distance_id":"@DT","p_distance_event_id":"@EV1","p_changes":{"distance":45,"config":{"total_ends":4,"arrows_per_end":6,"target_face_id":"@F1"}}}'), 1, $$select pg_temp.st_distance('DT') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'into_total_distance', null, pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@DU"}]}'), 1, $$select pg_temp.st_shots('DU') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'into_switched_distance', pg_temp.q('update_distance', '{"p_distance_id":"@D2","p_distance_event_id":"@EV2","p_changes":{"mode":"total"}}'), pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@D2","end_number":2,"shot_number":1}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$);

-- ============================================================
-- 期待値表: RPC × 観点 × 変種 × アクター
-- ============================================================
-- 実測は、この表の行ごとに呼び出し表の変種をそのアクターで実行して得る。
-- 結果が 'error:' で始まる行は、拒否されたことと、その理由をメッセージで固定する。
-- 拒否された行の状態が変化していないことも、状態の列で固定する。

create temp table rpc_expected (
  rpc text, aspect text check (aspect in ('success', 'unauthorized', 'conflict', 'invalid', 'idempotent')), variant text,
  actor text references rpc_actor, result text not null, state text not null,
  primary key (rpc, aspect, variant, actor)
);

insert into rpc_expected (rpc, aspect, variant, actor, result, state) values
  ('create_round', 'success', 'default', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40:shots:-]'),
  ('create_round', 'success', 'field_unmarked', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/field/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:-:false:6x6:0001:40:shots:-]'),
  ('create_round', 'success', 'empty_distances', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=0 distance_events=0 list=[]'),
  ('create_round', 'success', 'multi_distances', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=2 distance_events=2 list=[a:70:true:6x6:0001:40:shots:- b:50:true:6x6:0001:41:shots:-]'),
  ('create_round', 'success', 'name_50_chars', 'number_owner', 'ok', 'ret=applied round=[aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40:shots:-]'),
  ('create_round', 'success', 'at_limit', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:100:true:60x12:0001:40:shots:-]'),
  ('create_round', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]distance_is_marked_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'error:[PT422]distance_is_marked_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_format', 'number_owner', 'error:[PT422]round_format_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_bow_type', 'number_owner', 'error:[PT422]round_bow_type_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'name_51_chars', 'number_owner', 'error:[PT422]round_name_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_name', 'number_owner', 'error:[PT422]round_name_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_date', 'number_owner', 'error:[PT422]round_date_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_format', 'number_owner', 'error:[PT422]round_format_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_bow_type', 'number_owner', 'error:[PT422]round_bow_type_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_position_key', 'number_owner', 'error:[PT422]distance_position_key_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'marked_without_distance', 'number_owner', 'error:[PT422]distance_length_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'existing_round_id', 'number_owner', 'error:[23505]', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('create_round', 'invalid', 'existing_distance_id', 'number_owner', 'error:[23505]', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'existing_distance_event_id', 'number_owner', 'error:[23505]', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'unauthorized', 'replay_of_others_event', 'numberless_owner', 'error:[PT403]create_round_forbidden', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'unauthorized', 'replay_of_others_event', 'reader', 'error:[PT403]create_round_forbidden', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'event_id_of_update', 'number_owner', 'error:[PT422]round_event_id_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'success', 'duplicate_position_key', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=2 distance_events=2 list=[a:70:true:6x6:0001:40:shots:- a:70:true:6x6:0001:41:shots:-]'),
  ('create_round', 'invalid', 'distances_not_array', 'number_owner', 'error:[PT422]round_distances_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_distance_id', 'number_owner', 'error:[PT422]distance_id_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_id', 'number_owner', 'error:[PT422]round_id_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_distance_event_id', 'number_owner', 'error:[PT422]distance_event_id_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'fractional_total_ends', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]distance_length_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'second_distance_over_limit', 'number_owner', 'error:[PT422]distance_length_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'idempotent', 'replay', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40:shots:-]'),

  ('update_round', 'success', 'default', 'number_owner', 'ok', 'events=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound mode=target arrow_count=- disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'success', 'default', 'numberless_owner', 'ok', 'events=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound mode=target arrow_count=- disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'success', 'status', 'number_owner', 'ok', 'events=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false status=completed ret=applied fields=status'),
  ('update_round', 'success', 'status', 'numberless_owner', 'ok', 'events=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false status=completed ret=applied fields=status'),
  ('update_round', 'success', 'name_only', 'number_owner', 'ok', 'events=2 name=Only Name date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=applied fields=name'),
  ('update_round', 'success', 'field_with_unmarked', 'number_owner', 'ok', 'events=2 name=Field Renamed date=2026-01-01 format=field bow=barebow mode=target arrow_count=- disabled=false ret=applied fields=name,format,bow_type'),
  ('update_round', 'success', 'unmarked_resolved', 'number_owner', 'ok', 'events=2 name=Outdoor Renamed date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=applied fields=name,format,bow_type'),
  ('update_round', 'success', 'partial_invariant', 'number_owner', 'ok', 'events=2 name=Partly Renamed date=2026-01-01 format=field bow=recurve mode=target arrow_count=- disabled=false ret=applied fields=name rejected=format:INVARIANT'),
  ('update_round', 'unauthorized', 'default', 'reader', 'error:[PT403]update_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'unauthorized', 'default', 'numberless_teammate', 'error:[PT403]update_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'unmarked_remains', 'number_owner', 'ok', 'events=1 name=Matrix Field date=2026-01-01 format=field bow=recurve mode=target arrow_count=- disabled=false ret=none rejected=format:INVARIANT'),
  ('update_round', 'invalid', 'round_disabled', 'number_owner', 'ok', 'events=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=true ret=DISABLED'),
  ('update_round', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]update_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_format', 'number_owner', 'error:[PT422]round_format_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_bow_type', 'number_owner', 'error:[PT422]round_bow_type_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'name_51_chars', 'number_owner', 'error:[PT422]round_name_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_name', 'number_owner', 'error:[PT422]round_name_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_date', 'number_owner', 'error:[PT422]round_date_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_format', 'number_owner', 'error:[PT422]round_format_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_bow_type', 'number_owner', 'error:[PT422]round_bow_type_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_date', 'number_owner', 'error:[PT422]round_date_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'unknown_key', 'number_owner', 'error:[PT422]round_changes_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'empty_changes', 'number_owner', 'error:[PT422]round_changes_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'unknown_status', 'number_owner', 'error:[PT422]round_status_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_status', 'number_owner', 'error:[PT422]round_status_invalid', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=-'),
  ('update_round', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound mode=target arrow_count=- disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'idempotent', 'replay_partial', 'number_owner', 'ok', 'events=2 name=Partly Renamed date=2026-01-01 format=field bow=recurve mode=target arrow_count=- disabled=false ret=applied fields=name rejected=format:REJECTED'),

  ('create_distance', 'success', 'default', 'number_owner', 'ok', 'distances=1 distance_events=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true mode=shots total=- ret=applied'),
  ('create_distance', 'success', 'default', 'numberless_owner', 'ok', 'distances=1 distance_events=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true mode=shots total=- ret=applied'),
  ('create_distance', 'success', 'unmarked_in_field', 'number_owner', 'ok', 'distances=1 distance_events=1 position=c distance=- ends=4 arrows=3 face=0002 marked=false mode=shots total=- ret=applied'),
  ('create_distance', 'success', 'at_limit', 'number_owner', 'ok', 'distances=1 distance_events=1 position=c distance=100 ends=60 arrows=12 face=0002 marked=true mode=shots total=- ret=applied'),
  ('create_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]create_distance_forbidden', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'unauthorized', 'over_limit', 'reader', 'error:[PT403]create_distance_forbidden', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'ok', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=INVARIANT'),
  ('create_distance', 'invalid', 'round_disabled', 'number_owner', 'ok', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=DISABLED'),
  ('create_distance', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]create_distance_forbidden', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]distance_is_marked_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'missing_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'missing_position_key', 'number_owner', 'error:[PT422]distance_position_key_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'marked_without_distance', 'number_owner', 'error:[PT422]distance_length_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]distance_config_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]distance_length_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=-'),
  ('create_distance', 'invalid', 'existing_distance_id', 'number_owner', 'error:[23505]', 'distances=1 distance_events=1 position=a distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- ret=-'),
  ('create_distance', 'success', 'duplicate_position_key', 'number_owner', 'ok', 'distances=1 distance_events=1 position=a distance=30 ends=4 arrows=3 face=0002 marked=true mode=shots total=- ret=applied'),
  ('create_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'distances=1 distance_events=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true mode=shots total=- ret=applied'),

  ('update_distance', 'success', 'default', 'number_owner', 'ok', 'events=2 distance=55 ends=3 arrows=3 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'success', 'default', 'numberless_owner', 'ok', 'events=2 distance=55 ends=3 arrows=3 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'success', 'distance_only', 'number_owner', 'ok', 'events=2 distance=40 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=distance'),
  ('update_distance', 'success', 'config_only', 'number_owner', 'ok', 'events=2 distance=70 ends=3 arrows=3 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'field_marked_to_unmarked', 'number_owner', 'ok', 'events=2 distance=- ends=4 arrows=3 face=0002 marked=false mode=shots total=- disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'with_shots_distance_only', 'number_owner', 'ok', 'events=2 distance=40 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=distance'),
  ('update_distance', 'success', 'with_shots_config_fits', 'number_owner', 'ok', 'events=2 distance=50 ends=4 arrows=6 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'with_shots_unmarked_to_marked', 'number_owner', 'ok', 'events=3 distance=60 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=is_marked'),
  ('update_distance', 'success', 'with_shots_unmarked_stays', 'number_owner', 'ok', 'events=2 distance=45 ends=6 arrows=6 face=0001 marked=false mode=shots total=- disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'marked_with_distance_same_save', 'number_owner', 'ok', 'events=2 distance=60 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'partial_config_unfit', 'number_owner', 'ok', 'events=2 distance=45 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=distance rejected=config:UNFIT'),
  ('update_distance', 'success', 'at_limit_config', 'number_owner', 'ok', 'events=2 distance=70 ends=60 arrows=12 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'at_limit_distance', 'number_owner', 'ok', 'events=2 distance=100 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=distance'),
  ('update_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]update_distance_forbidden', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'unauthorized', 'over_limit', 'reader', 'error:[PT403]update_distance_forbidden', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=none rejected=is_marked:INVARIANT'),
  ('update_distance', 'invalid', 'marked_distance_cleared', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=none rejected=distance:INVARIANT'),
  ('update_distance', 'invalid', 'with_shots_arrows_unfit', 'number_owner', 'ok', 'events=1 distance=50 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=none rejected=config:UNFIT'),
  ('update_distance', 'invalid', 'with_shots_ends_unfit', 'number_owner', 'ok', 'events=1 distance=50 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=none rejected=config:UNFIT'),
  ('update_distance', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=true ret=DISABLED'),
  ('update_distance', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=MISSING'),
  ('update_distance', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]distance_is_marked_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'marked_with_unset_distance', 'number_owner', 'error:[PT422]distance_length_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_missing_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_target_face_null', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'distance_zero', 'number_owner', 'error:[PT422]distance_length_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]distance_length_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_total_ends_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_arrows_per_end_over_limit', 'number_owner', 'error:[PT422]distance_config_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'unknown_key', 'number_owner', 'error:[PT422]distance_changes_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'empty_changes', 'number_owner', 'error:[PT422]distance_changes_invalid', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('update_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 distance=55 ends=3 arrows=3 face=0002 marked=true mode=shots total=- disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'idempotent', 'replay_partial', 'number_owner', 'ok', 'events=2 distance=45 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=distance rejected=config:REJECTED'),

  ('disable_round', 'success', 'sole_number_owner', 'number_owner', 'ok', 'events=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=true'),
  ('disable_round', 'success', 'sole_numberless_owner', 'numberless_owner', 'ok', 'events=2 name=Matrix Sole Numberless date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=true'),
  ('disable_round', 'unauthorized', 'other_owners', 'number_owner', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'numberless_owner', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'reader', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'numberless_teammate', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'unauthorized', 'sole_owner', 'reader', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]disable_round_forbidden', 'events=1 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false'),
  ('disable_round', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=true'),
  ('disable_round', 'idempotent', 'already_disabled', 'number_owner', 'ok', 'events=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=true'),

  ('disable_distance', 'success', 'default', 'number_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=true ret=applied'),
  ('disable_distance', 'success', 'default', 'numberless_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=true ret=applied'),
  ('disable_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]disable_distance_forbidden', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=-'),
  ('disable_distance', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=MISSING'),
  ('disable_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=true ret=applied'),
  ('disable_distance', 'idempotent', 'already_disabled', 'number_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=true ret=DISABLED'),

  ('record_shots', 'success', 'single', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'single', 'numberless_owner', 'ok', 'events=1 shots=[1#1:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'reassign_shooter', 'number_owner', 'ok', 'events=3 shots=[1#1:9/s2 1#2:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'reassign_shooter', 'numberless_owner', 'ok', 'events=3 shots=[1#1:9/s2 1#2:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'batch_overwrite_and_proxy', 'number_owner', 'ok', 'events=5 shots=[1#1:9/s1 1#2:9/s1 2#1:7/s1 2#2:5/s2] ret=[applied{score,shooter_number,position},applied{score,shooter_number,position},applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'batch_partial_unfit', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1] ret=[applied{score,shooter_number,position},UNFIT]'),
  ('record_shots', 'success', 'last_cell_of_range', 'number_owner', 'ok', 'events=1 shots=[6#6:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'same_cell_later_event_wins', 'number_owner', 'ok', 'events=2 shots=[1#1:7/s1] ret=[applied{score,shooter_number,position},applied{score,shooter_number,position}]'),
  ('record_shots', 'unauthorized', 'default', 'reader', 'error:[PT403]record_shots_forbidden', 'events=0 shots=[] ret=-'),
  ('record_shots', 'success', 'unowned_number', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s4] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'invalid', 'shooter_out_of_range', 'number_owner', 'error:[PT422]shot_shooter_number_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'batch_with_invalid_shooter', 'number_owner', 'error:[PT422]shot_shooter_number_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=0 shots=[] ret=[MISSING]'),
  ('record_shots', 'invalid', 'end_out_of_range', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'score_not_on_target', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'shot_number_out_of_range', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=0 shots=[] ret=[DISABLED]'),
  ('record_shots', 'invalid', 'missing_score_str', 'number_owner', 'error:[PT422]shot_score_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_score_int', 'number_owner', 'error:[PT422]shot_score_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_end_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_shot_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]shot_event_id_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'invalid_distance_id', 'number_owner', 'error:[PT422]shot_distance_id_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'shots_not_array', 'number_owner', 'error:[PT422]shot_list_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'null_shooter', 'number_owner', 'error:[PT422]shot_shooter_number_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'zero_shot_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'negative_shot_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'fractional_shot_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'idempotent', 'replay', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'success', 'without_position_clears', 'number_owner', 'ok', 'events=2 shots=[1#1:9/s1] ret=[applied{score,shooter_number,position}]'),
  ('record_shots', 'invalid', 'position_x_only', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_y_only', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_not_number', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_nan', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_x_1000', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_y_minus_1000', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'position_rounds_to_1000', 'number_owner', 'error:[PT422]shot_position_invalid', 'events=0 shots=[] ret=-'),
  ('clear_shots', 'success', 'single', 'number_owner', 'ok', 'events=3 shots=[1#2:9/s1] ret=[applied]'),
  ('clear_shots', 'success', 'single', 'numberless_owner', 'ok', 'events=3 shots=[1#2:9/s1] ret=[applied]'),
  ('clear_shots', 'success', 'batch', 'number_owner', 'ok', 'events=4 shots=[] ret=[applied,applied]'),
  ('clear_shots', 'unauthorized', 'default', 'reader', 'error:[PT403]clear_shots_forbidden', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'empty_cell', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=[DISABLED]'),
  ('clear_shots', 'invalid', 'same_cell_of_other_distance', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'missing_shot_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'invalid', 'missing_end_number', 'number_owner', 'error:[PT422]shot_cell_invalid', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]shot_event_id_invalid', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'invalid', 'invalid_distance_id', 'number_owner', 'error:[PT422]shot_distance_id_invalid', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'invalid', 'shots_not_array', 'number_owner', 'error:[PT422]shot_list_invalid', 'events=2 shots=[1#1:X/s1 1#2:9/s1] ret=-'),
  ('clear_shots', 'idempotent', 'replay', 'number_owner', 'ok', 'events=3 shots=[1#2:9/s1] ret=[applied]'),

  ('leave_round', 'success', 'default', 'number_owner', 'ok', 'owners=[A:-] events=1 changes=[LEFT/E/-/E] ret=applied'),
  ('leave_round', 'success', 'default', 'numberless_owner', 'ok', 'owners=[E:1] events=1 changes=[LEFT/A/-/A] ret=applied'),
  ('leave_round', 'unauthorized', 'default', 'reader', 'error:[PT403]leave_round_forbidden', 'owners=[A:- E:1] events=1 changes=[] ret=-'),
  ('leave_round', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A:- E:1] events=1 changes=[] ret=MISSING'),
  ('split_round', 'success', 'default', 'number_owner', 'ok', 'owners=[A:-] events=1 changes=[LEFT/E/-/E] new_owners=[E:1] new_changes=[ADDED/E/1/E] rounds_added=1'),
  ('split_round', 'success', 'default', 'numberless_owner', 'ok', 'owners=[E:1] events=1 changes=[LEFT/A/-/A] new_owners=[A:-] new_changes=[ADDED/A/-/A] rounds_added=1'),
  ('split_round', 'unauthorized', 'default', 'reader', 'error:[PT403]split_round_forbidden', 'owners=[A:- E:1] events=1 changes=[] new_owners=[] new_changes=[] rounds_added=0'),
  ('split_round', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]split_round_forbidden', 'owners=[A:- E:1] events=1 changes=[] new_owners=[] new_changes=[] rounds_added=0'),
  ('set_round_owner_number', 'success', 'default', 'number_owner', 'ok', 'owners=[A:2 E:1] events=1 changes=[NUMBER_CHANGED/A/2/E] ret=applied'),
  ('set_round_owner_number', 'success', 'default', 'numberless_owner', 'ok', 'owners=[A:2 E:1] events=1 changes=[NUMBER_CHANGED/A/2/A] ret=applied'),
  ('set_round_owner_number', 'success', 'take_over', 'number_owner', 'ok', 'owners=[A:1 E:-] events=1 changes=[NUMBER_CHANGED/E/-/E NUMBER_CHANGED/A/1/E] ret=applied'),
  ('set_round_owner_number', 'unauthorized', 'default', 'reader', 'error:[PT403]set_round_owner_number_forbidden', 'owners=[A:- E:1] events=1 changes=[] ret=-'),
  ('set_round_owner_number', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A:- E:1] events=1 changes=[] ret=MISSING'),
  ('set_round_owner_number', 'invalid', 'round_disabled', 'number_owner', 'ok', 'owners=[E:1] events=2 changes=[] ret=DISABLED'),
  ('set_round_owner_number', 'invalid', 'not_owner', 'number_owner', 'ok', 'owners=[A:- E:1] events=1 changes=[] ret=NOT_OWNER'),
  ('set_round_owner_number', 'idempotent', 'replay', 'number_owner', 'ok', 'owners=[A:2 E:1] events=1 changes=[NUMBER_CHANGED/A/2/E] ret=applied'),
  ('create_team', 'success', 'default', 'team_admin', 'ok', 'new_teams=1 members=[TR:admin]'),
  ('create_team', 'success', 'default', 'team_member', 'ok', 'new_teams=1 members=[TMB:admin]'),
  ('create_team', 'success', 'default', 'outsider', 'ok', 'new_teams=1 members=[TOUT:admin]'),
  ('create_team', 'conflict', 'unnamed', 'nameless', 'error:[PT409]team_creator_unnamed', 'new_teams=0 members=[]'),
  ('join_team', 'success', 'default', 'outsider', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TOUT:member@new TR:admin@old TR2:admin@old] code=original ret=TG'),
  ('join_team', 'conflict', 'unnamed', 'nameless', 'error:[PT409]team_joiner_unnamed', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('join_team', 'idempotent', 'member', 'team_member', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original ret=TG'),
  ('join_team', 'conflict', 'unknown_code', 'outsider', 'error:[PT409]team_invite_code_unmatched', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'success', 'default', 'team_admin', 'ok', 'name=Renamed Team members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'unauthorized', 'default', 'team_member', 'error:[PT403]rename_team_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'unauthorized', 'default', 'outsider', 'error:[PT403]rename_team_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team', 'success', 'default', 'team_admin', 'ok', 'name=- members=[] code=none'),
  ('delete_team', 'unauthorized', 'default', 'team_member', 'error:[PT403]delete_team_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team', 'unauthorized', 'default', 'outsider', 'error:[PT403]delete_team_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team_invite_code', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=none'),
  ('delete_team_invite_code', 'unauthorized', 'default', 'team_member', 'error:[PT403]delete_team_invite_code_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team_invite_code', 'unauthorized', 'default', 'outsider', 'error:[PT403]delete_team_invite_code_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:admin@new TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'unauthorized', 'default', 'team_member', 'error:[PT403]set_team_member_role_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'unauthorized', 'default', 'outsider', 'error:[PT403]set_team_member_role_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('issue_team_invite_code', 'success', 'default', 'team_admin', 'ok', 'name=No Code members=[TMB:member@old TR:admin@old] code=new returned=true'),
  ('issue_team_invite_code', 'unauthorized', 'default', 'team_member', 'error:[PT403]issue_team_invite_code_forbidden', 'name=No Code members=[TMB:member@old TR:admin@old] code=none returned=-'),
  ('issue_team_invite_code', 'unauthorized', 'default', 'outsider', 'error:[PT403]issue_team_invite_code_forbidden', 'name=No Code members=[TMB:member@old TR:admin@old] code=none returned=-'),
  ('remove_team_member', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'default', 'team_member', 'error:[PT403]remove_team_member_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'default', 'outsider', 'error:[PT403]remove_team_member_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'success', 'self_admin', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR2:admin@old] code=original'),
  ('remove_team_member', 'success', 'self_member', 'team_member', 'ok', 'name=Target members=[TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'self_outsider', 'outsider', 'error:[PT403]remove_team_member_forbidden', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'owner_role', 'team_admin', 'error:[23514]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('issue_team_invite_code', 'invalid', 'code_exists', 'team_admin', 'error:[23505]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'invalid', 'empty_name', 'team_admin', 'error:[23514]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),


  ('save_round_as_preset', 'success', 'default', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'name_50_chars', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'at_limit', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=1 distances=[a:100:true:60x12:0001]'),
  ('save_round_as_preset', 'invalid', 'name_51_chars', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'invalid_format', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'invalid_bow_type', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_name', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_format', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_bow_type', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_position_key', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_is_marked', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_target_face', 'number_owner', 'error:[23502]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'marked_without_distance', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'total_ends_zero', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'distance_over_limit', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[23514]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'unknown_target_face', 'number_owner', 'error:[23503]', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'idempotent', 'duplicate_save', 'number_owner', 'ok', 'presets=2 owner=number_owner format=field bow=compound distance_rows=4 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),

  -- 小計入力の距離と近射(rounds/aggregate-input)
  ('create_round', 'success', 'blank_bale', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/blank_bale/0] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=0 distance_events=0 list=[]'),
  ('create_round', 'success', 'total_distance', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve/target/-] rounds=1 round_events=1 owners=1 owner_events=[ADDED/E/1/E] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40:total:-]'),
  ('create_round', 'invalid', 'blank_bale_with_distance', 'number_owner', 'error:[PT422]round_distances_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_mode', 'number_owner', 'error:[PT422]round_mode_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_distance_mode', 'number_owner', 'error:[PT422]distance_mode_invalid', 'ret=- round=[-] rounds=0 round_events=0 owners=0 owner_events=[] distances=0 distance_events=0 list=[]'),
  ('create_distance', 'success', 'total_mode', 'number_owner', 'ok', 'distances=1 distance_events=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true mode=total total=- ret=applied'),
  ('create_distance', 'invalid', 'into_blank_bale', 'number_owner', 'ok', 'distances=0 distance_events=0 position=- distance=- ends=- arrows=- face=- marked=- mode=- total=- ret=INVARIANT'),
  ('update_round', 'success', 'arrow_count', 'number_owner', 'ok', 'events=2 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=10 disabled=false ret=applied fields=arrow_count'),
  ('update_round', 'success', 'arrow_count_at_limit', 'number_owner', 'ok', 'events=2 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=720 disabled=false ret=applied fields=arrow_count'),
  ('update_round', 'invalid', 'arrow_count_negative', 'number_owner', 'error:[PT422]round_arrow_count_invalid', 'events=1 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=0 disabled=false ret=-'),
  ('update_round', 'invalid', 'arrow_count_over_limit', 'number_owner', 'error:[PT422]round_arrow_count_invalid', 'events=1 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=0 disabled=false ret=-'),
  ('update_round', 'invalid', 'arrow_count_fractional', 'number_owner', 'error:[PT422]round_arrow_count_invalid', 'events=1 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=0 disabled=false ret=-'),
  ('update_round', 'invalid', 'arrow_count_on_target', 'number_owner', 'ok', 'events=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve mode=target arrow_count=- disabled=false ret=none rejected=arrow_count:INVARIANT'),
  ('update_round', 'idempotent', 'arrow_count_replay', 'number_owner', 'ok', 'events=2 name=Matrix Blank Bale date=2026-01-01 format=outdoor bow=recurve mode=blank_bale arrow_count=10 disabled=false ret=applied fields=arrow_count'),
  ('update_distance', 'success', 'mode_to_total', 'number_owner', 'ok', 'events=2 distance=70 ends=6 arrows=6 face=0001 marked=true mode=total total=- disabled=false ret=applied fields=mode'),
  ('update_distance', 'success', 'mode_back_to_shots', 'number_owner', 'ok', 'events=2 distance=40 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=mode'),
  ('update_distance', 'success', 'mode_to_total_with_shots', 'number_owner', 'ok', 'events=2 distance=50 ends=6 arrows=6 face=0001 marked=true mode=total total=19 disabled=false events=4 shots=[] ret=applied fields=mode'),
  ('update_distance', 'success', 'mode_to_shots_with_total', 'number_owner', 'ok', 'events=3 distance=60 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=mode'),
  ('update_distance', 'success', 'mode_same', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=applied fields=mode'),
  ('update_distance', 'idempotent', 'mode_replay', 'number_owner', 'ok', 'events=2 distance=50 ends=6 arrows=6 face=0001 marked=true mode=total total=19 disabled=false events=4 shots=[] ret=applied fields=mode'),
  ('update_distance', 'success', 'total_at_limit', 'number_owner', 'ok', 'events=2 distance=40 ends=6 arrows=6 face=0001 marked=true mode=total total=360 disabled=false ret=applied fields=total'),
  ('update_distance', 'success', 'total_zero', 'number_owner', 'ok', 'events=2 distance=40 ends=6 arrows=6 face=0001 marked=true mode=total total=0 disabled=false ret=applied fields=total'),
  ('update_distance', 'invalid', 'total_over_limit', 'number_owner', 'ok', 'events=1 distance=40 ends=6 arrows=6 face=0001 marked=true mode=total total=- disabled=false ret=none rejected=total:UNFIT'),
  ('update_distance', 'success', 'total_at_face_limit', 'number_owner', 'ok', 'events=2 distance=50 ends=12 arrows=3 face=0010 marked=true mode=total total=216 disabled=false ret=applied fields=total'),
  ('update_distance', 'invalid', 'total_over_face_limit', 'number_owner', 'ok', 'events=1 distance=50 ends=12 arrows=3 face=0010 marked=true mode=total total=- disabled=false ret=none rejected=total:UNFIT'),
  ('update_distance', 'invalid', 'total_negative', 'number_owner', 'error:[PT422]distance_total_invalid', 'events=1 distance=40 ends=6 arrows=6 face=0001 marked=true mode=total total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'total_fractional', 'number_owner', 'error:[PT422]distance_total_invalid', 'events=1 distance=40 ends=6 arrows=6 face=0001 marked=true mode=total total=- disabled=false ret=-'),
  ('update_distance', 'invalid', 'total_on_shots', 'number_owner', 'ok', 'events=1 distance=70 ends=6 arrows=6 face=0001 marked=true mode=shots total=- disabled=false ret=none rejected=total:UNFIT'),
  ('update_distance', 'success', 'config_within_total', 'number_owner', 'ok', 'events=3 distance=60 ends=5 arrows=6 face=0001 marked=true mode=total total=300 disabled=false ret=applied fields=config'),
  ('update_distance', 'invalid', 'config_over_total', 'number_owner', 'ok', 'events=3 distance=45 ends=6 arrows=6 face=0001 marked=true mode=total total=300 disabled=false ret=applied fields=distance rejected=config:UNFIT'),
  ('record_shots', 'invalid', 'into_total_distance', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'into_switched_distance', 'number_owner', 'ok', 'events=4 shots=[] ret=[UNFIT]');


-- 区分・天気・風。値の拒否(PT422)、3項目を1回で変える、天気を未設定へ戻す、キーの無い変更が他の項目を変えない、作成の既定。
-- 観測は、ラウンドの区分・天気・風(未設定は-)と、最新の履歴が更新ならその効いた項目と、効いた項目の値。
-- 効いた項目は名前順に並べる(順は契約でない)。作成の履歴の行は、区分の導入前の行と同じ形のfixtureのため、更新のときだけ見る。
create function pg_temp.st_round_meta(p_alias text) returns text
language sql stable
as $$
  select coalesce((
    select format('events=%s category=%s weather=%s wind=%s', (select count(*) from round_events where round_id = r.id),
        r.category, coalesce(r.weather, '-'), coalesce(r.wind, '-'))
      || case when e.type = 'UPDATED' then format(' fields=%s last=[%s]',
          array_to_string(array(select f from unnest(e.set_fields) f order by f), ','),
          (select string_agg(f || '=' || coalesce(case f when 'category' then e.category when 'weather' then e.weather when 'wind' then e.wind end, '-'), ',' order by f)
            from unnest(e.set_fields) f where f in ('category', 'weather', 'wind')))
        else '' end
    from rounds r
    left join lateral (select * from round_events where round_id = r.id order by seq desc limit 1) e on true
    where r.id = pg_temp.id(p_alias)
  ), 'round=absent')
$$;

create function pg_temp.st_round_meta_created() returns text
language sql stable
as $$
  select format('rounds=%s category=%s weather=%s wind=%s event_category=%s',
    count(r.id), coalesce(max(r.category), '-'), coalesce(max(r.weather), '-'), coalesce(max(r.wind), '-'),
    coalesce((select max(category) from round_events where round_id = pg_temp.id('RN')), '-'))
  from rounds r where r.id = pg_temp.id('RN')
$$;

insert into rpc_call (rpc, aspect, variant, setup, call, repeat, probe) values
  ('create_round', 'success', 'category_default', null, pg_temp.q('create_round'), 1, 'select pg_temp.st_round_meta_created()'),
  ('update_round', 'success', 'meta_all', null, pg_temp.q('update_round', '{"p_changes":{"category":"match","weather":"rain","wind":"strong"}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'success', 'meta_weather_to_null', pg_temp.q('update_round', '{"p_round_event_id":"@EV2","p_changes":{"weather":"rain","wind":"weak"}}'), pg_temp.q('update_round', '{"p_changes":{"weather":null}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'success', 'meta_untouched_by_name_only', pg_temp.q('update_round', '{"p_round_event_id":"@EV2","p_changes":{"category":"match","weather":"rain","wind":"weak"}}'), pg_temp.q('update_round', '{"p_changes":{"name":"Only Name"}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'category_null', null, pg_temp.q('update_round', '{"p_changes":{"category":null}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'category_unknown', null, pg_temp.q('update_round', '{"p_changes":{"category":"tournament"}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'category_number', null, pg_temp.q('update_round', '{"p_changes":{"category":1}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'weather_unknown', null, pg_temp.q('update_round', '{"p_changes":{"weather":"hail"}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'weather_number', null, pg_temp.q('update_round', '{"p_changes":{"weather":1}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'wind_unknown', null, pg_temp.q('update_round', '{"p_changes":{"wind":"gale"}}'), 1, $$select pg_temp.st_round_meta('R1')$$),
  ('update_round', 'invalid', 'wind_number', null, pg_temp.q('update_round', '{"p_changes":{"wind":1}}'), 1, $$select pg_temp.st_round_meta('R1')$$);

insert into rpc_expected (rpc, aspect, variant, actor, result, state) values
  ('create_round', 'success', 'category_default', 'number_owner', 'ok', 'rounds=1 category=practice weather=- wind=- event_category=practice'),
  ('update_round', 'success', 'meta_all', 'number_owner', 'ok', 'events=2 category=match weather=rain wind=strong fields=category,weather,wind last=[category=match,weather=rain,wind=strong]'),
  ('update_round', 'success', 'meta_weather_to_null', 'number_owner', 'ok', 'events=3 category=practice weather=- wind=weak fields=weather last=[weather=-]'),
  ('update_round', 'success', 'meta_untouched_by_name_only', 'number_owner', 'ok', 'events=3 category=match weather=rain wind=weak fields=name last=[]'),
  ('update_round', 'invalid', 'category_null', 'number_owner', 'error:[PT422]round_category_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'category_unknown', 'number_owner', 'error:[PT422]round_category_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'category_number', 'number_owner', 'error:[PT422]round_category_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'weather_unknown', 'number_owner', 'error:[PT422]round_weather_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'weather_number', 'number_owner', 'error:[PT422]round_weather_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'wind_unknown', 'number_owner', 'error:[PT422]round_wind_invalid', 'events=1 category=practice weather=- wind=-'),
  ('update_round', 'invalid', 'wind_number', 'number_owner', 'error:[PT422]round_wind_invalid', 'events=1 category=practice weather=- wind=-');


-- コードRPCの認可行列。チームの有無と番号の有無を認可条件にしない。
insert into public.round_invites (round_id, code, expires_at) values (pg_temp.id('R1'), '0123456789AB', now() + interval '1 day');
insert into rpc_actor (actor, alias) values ('missing_user', 'UNKNOWN');
insert into rpc_call (rpc, aspect, variant, setup, call, repeat, probe) values
 ('issue_round_invite_code', 'success', 'default', null, pg_temp.resolve('select public.issue_round_invite_code(''@R3'', 3600)'), 1,
  $$select format('codes=%s returned=%s', (select count(*) from round_invites where round_id = pg_temp.id('R3')), coalesce($1 like '(' || (select code from round_invites where round_id = pg_temp.id('R3')) || ',%', false))$$),
 ('delete_round_invite_code', 'success', 'default', null, pg_temp.resolve('select public.delete_round_invite_code(''@R1'')'), 1,
  $$select 'codes=' || count(*) from round_invites where round_id = pg_temp.id('R1')$$),
 ('join_round', 'success', 'default', null, 'select public.join_round(''0123456789AB'')', 1,
  $$select format('owners=%s added=%s returned=%s', (select count(*) from round_owners where round_id = pg_temp.id('R1')), (select count(*) from round_owner_events where round_id = pg_temp.id('R1')), coalesce($1::uuid = pg_temp.id('R1'), false))$$);

insert into rpc_expected (rpc, aspect, variant, actor, result, state)
select fn, 'success', 'default', actor,
 case
  when fn = 'join_round' and actor in ('nameless', 'missing_user') then 'error:[PT409]round_joiner_unnamed'
  when actor = 'missing_user' then 'error:[PT403]' || fn || '_forbidden'
  when fn = 'join_round' then 'ok'
  when fn = 'issue_round_invite_code' and actor = 'number_owner' then 'ok'
  when fn = 'delete_round_invite_code' and actor in ('number_owner', 'numberless_owner') then 'ok'
  else 'error:[PT403]' || fn || '_forbidden' end,
 case fn
  when 'issue_round_invite_code' then case when actor = 'number_owner' then 'codes=1 returned=t' else 'codes=0 returned=f' end
  when 'delete_round_invite_code' then case when actor in ('number_owner', 'numberless_owner') then 'codes=0' else 'codes=1' end
  else case when actor in ('number_owner', 'numberless_owner') then 'owners=2 added=0 returned=t'
    when actor in ('nameless', 'missing_user') then 'owners=2 added=0 returned=f'
    else 'owners=3 added=1 returned=t' end end
from rpc_actor cross join (values ('issue_round_invite_code'), ('delete_round_invite_code'), ('join_round')) as f(fn);

-- 招待の照会は、名前の有無・所有・所属を条件にしない(実在する本人かも問わない)。
insert into rpc_call (rpc, aspect, variant, setup, call, repeat, probe) values
 ('lookup_team_invite', 'success', 'default', null,
  'select concat_ws(''/'', name, array_to_string(admin_names, '',''), member_count) from public.lookup_team_invite(''MatrixCodeTarget'')', 1, $$select coalesce($1, '-')$$),
 ('lookup_round_invite', 'success', 'default', null,
  'select concat_ws(''/'', name, date, array_to_string(owner_names, '','')) from public.lookup_round_invite(''0123456789AB'')', 1,
  $$select coalesce($1, '-')$$);
insert into rpc_expected (rpc, aspect, variant, actor, result, state)
select fn, 'success', 'default', actor,
 'ok', state
from rpc_actor cross join (values
 ('lookup_team_invite', 'Target/TR,TR2/4'),
 ('lookup_round_invite', 'Matrix Outdoor/2026-01-01/E,A')) as f(fn, state);

create temp table rpc_actual as
select e.rpc, e.aspect, e.variant, e.actor, r.result, r.state
from rpc_expected e
join rpc_call c using (rpc, aspect, variant)
cross join lateral pg_temp.rpc_run(e.actor, c.setup, c.call, c.repeat, c.probe) as r;

-- ============================================================
-- 検証
-- ============================================================

select is_empty(
  $$select coalesce(a.rpc, e.rpc) as rpc, coalesce(a.aspect, e.aspect) as aspect,
      coalesce(a.variant, e.variant) as variant, coalesce(a.actor, e.actor) as actor,
      a.result as actual_result, e.result as expected_result, a.state as actual_state, e.state as expected_state
    from rpc_actual a
    full join rpc_expected e on (a.rpc, a.aspect, a.variant, a.actor) = (e.rpc, e.aspect, e.variant, e.actor)
    where a.result is distinct from e.result or a.state is distinct from e.state$$,
  '全RPCの実測（結果と呼び出し後の状態）が期待値表と一致する'
);

select * from finish();

rollback;
