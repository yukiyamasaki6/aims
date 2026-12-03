-- RPCの「RPC × 観点 × アクター」マトリクステスト。
-- 現在の挙動を期待値表として固定し、RPCの変更を表の差分として見えるようにする。
-- 個別のデータの振る舞い（イベントの順序、射影、CASCADEなど）は rounds.sql で確認し、このファイルは全体の一覧性を担う。
--
-- 観点
--   success: 正常系。権限のある実行者が有効な入力で呼ぶ
--   unauthorized: 権限なし。操作が許されない利用者か、許されない状態の対象に呼ぶ
--   invalid: 不正・無効な入力。権限のある実行者が、拒否される入力（契約の不一致はPT422）、または効かない入力（応答のreasonで返し、何も記録しない）で呼ぶ
--   idempotent: 冪等性。同じevent_idで2回呼び、2回目も成功してイベントもrevisionも増えない
--     save_round_as_presetはevent_idを持たないため、同じ入力の重複保存の扱いを固定する
-- アクター(ラウンド)
--   number_owner: 射手1の所有者。numberless_owner: 番号を持たない所有者
--   reader: 所有者でなく、所有者(射手1のE)と同じチームのメンバーとして読めるだけの利用者
--   numberless_teammate: 所有者でなく、番号を持たない所有者Aとだけ同じチームのメンバーとして読めるだけの利用者。読める範囲が広がっても書き込めないことを、代表のRPCで固定する
-- アクター(チーム)
--   team_admin: 対象のチームの管理者(管理者はもう1人いる)。team_member: 管理者でないメンバー
--   outsider: 対象のチームのメンバーでない、別のチームの管理者。nameless: 名前を決めていない利用者
--   anonの実行拒否は rls_matrix.sql の関数EXECUTE表が固定済みのため、ここでは扱わない
--
-- 実測は 'ok' か 'error:<メッセージ>' に正規化し、呼び出し後の状態（イベント件数、revision、射影の値）と併せて期待値表と比較する。
-- 拒否はPT403（認可）とPT422（契約の不一致）を、'error:[PT403]<メッセージ>' のようにSQLSTATE付きで固定する。それ以外はメッセージで区別する。
-- チームのRPCと、所有者と番号を変えるRPC(add_round_owner、leave_round、assign_round_shooter、unassign_round_shooter)の拒否、
-- 射手の変更履歴の操作のIDの拒否(create_roundのp_shooter_event_id、add_round_shooterのp_event_id)は、
-- メッセージを定めないため、'error:[SQLSTATE]' だけを固定する。
-- 成功した呼び出しは、戻り値の要約（効いたか、効いた項目、効かなかった項目と理由）を状態の末尾に付けて固定する。
-- 拒否された呼び出しの状態は、サブトランザクションの巻き戻し後に測る。RPCが例外にせず黙って成功した場合は、状態の変化として検出される。

begin;

select plan(1);

-- ============================================================
-- fixture
-- ============================================================
-- 識別子は別名で扱う。呼び出しSQLと期待値では '@R1' のように別名で参照し、q() が実際のuuidへ置き換える。
--   E/A/N: 射手1の所有者・番号を持たない所有者・読めるだけの利用者(Eと同じチーム)
--   M: EとAの両方と同じチームの、所有者でない利用者。F: 以前はEと同じチームで、今はAとだけ同じチームの利用者
--   R1/R2: outdoorのラウンドとfieldのラウンド（射手1の所有者E、番号を持たない所有者A、利用者に紐づかない射手2）
--   R3/R4: 所有者がEだけ(射手1)と、番号を持たない所有者Aだけのラウンド
--   TG/TN/TO: 対象のチーム(招待コードあり)、招待コードの無い対象のチーム、別のチーム。TR/TR2は管理者、TMB/TMB2はメンバー、
--   TOUTは別のチームの管理者、TNNは名前を決めていない利用者
--   NT: create_teamが新規に作るチーム
--   D1: R1の距離（得点なし）、D2: R1の距離（得点2件）、D3: R2のUnmarkedの距離（得点1件）
--   RN/DN/DN2: 作成系RPCが新規に作るラウンド・距離。DEV/DEV2はその初期距離のイベントID
--   EV1〜EV3: 呼び出しごとのevent_id。ケースは巻き戻されるため、ケース間で使い回せる
--   SEV: create_roundの射手1の操作のID
--   矢はIDでなくマス(距離、エンド、番号)で指す。D2の1エンド目のマス1・2とD3の1エンド目のマス1に矢がある
--   F1/F2: シードの的。UNKNOWN: どこにも存在しないID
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
  ('SEV',     'c0000000-0000-0000-0000-0000000000e9'),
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
  ('NT',      'c0000000-0000-0000-0000-000000000074'),
  ('F1',      'a1000000-0000-0000-0000-000000000001'),
  ('F2',      'a1000000-0000-0000-0000-000000000002'),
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

insert into public.round_owners (round_id, user_id)
select pg_temp.id(v.round), pg_temp.id(v.usr)
from (values ('R1', 'E'), ('R1', 'A'), ('R2', 'E'), ('R2', 'A'), ('R3', 'E'), ('R4', 'A')) as v(round, usr);

insert into public.round_shooters (round_id, shooter_number, user_id)
select pg_temp.id(v.round), v.n, pg_temp.id(v.usr)
from (values ('R1', 1, 'E'), ('R1', 2, null), ('R2', 1, 'E'), ('R2', 2, null), ('R3', 1, 'E'), ('R4', 2, null)) as v(round, n, usr);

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

insert into public.round_events (event_id, round_id, type, author_id, revision, name, date, format, bow_type) values
  ('c0000000-0000-0000-0000-00000000f001', pg_temp.id('R1'), 'CREATED', pg_temp.id('E'), 1, 'Matrix Outdoor', '2026-01-01', 'outdoor', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f002', pg_temp.id('R2'), 'CREATED', pg_temp.id('E'), 1, 'Matrix Field', '2026-01-01', 'field', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f003', pg_temp.id('R3'), 'CREATED', pg_temp.id('E'), 1, 'Matrix Sole Number', '2026-01-01', 'outdoor', 'recurve'),
  ('c0000000-0000-0000-0000-00000000f004', pg_temp.id('R4'), 'CREATED', pg_temp.id('A'), 1, 'Matrix Sole Numberless', '2026-01-01', 'outdoor', 'recurve');

insert into public.distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked) values
  (pg_temp.id('D1'), pg_temp.id('R1'), 'a', 70, 6, 6, pg_temp.id('F1'), true),
  (pg_temp.id('D2'), pg_temp.id('R1'), 'b', 50, 6, 6, pg_temp.id('F1'), true),
  (pg_temp.id('D3'), pg_temp.id('R2'), 'a', null, 6, 6, pg_temp.id('F1'), false);

insert into public.distance_events (event_id, round_id, distance_id, type, author_id, revision, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id) values
  ('c0000000-0000-0000-0000-00000000f011', pg_temp.id('R1'), pg_temp.id('D1'), 'CREATED', pg_temp.id('E'), 1, 'a', 70, true, 6, 6, pg_temp.id('F1')),
  ('c0000000-0000-0000-0000-00000000f012', pg_temp.id('R1'), pg_temp.id('D2'), 'CREATED', pg_temp.id('E'), 1, 'b', 50, true, 6, 6, pg_temp.id('F1')),
  ('c0000000-0000-0000-0000-00000000f013', pg_temp.id('R2'), pg_temp.id('D3'), 'CREATED', pg_temp.id('E'), 1, 'a', null, false, 6, 6, pg_temp.id('F1'));

insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int) values
  (pg_temp.id('R1'), pg_temp.id('D2'), 1, 1, 1, 'X', 10),
  (pg_temp.id('R1'), pg_temp.id('D2'), 1, 2, 1, '9', 9),
  (pg_temp.id('R2'), pg_temp.id('D3'), 1, 1, 1, '9', 9);

insert into public.shot_events (event_id, round_id, distance_id, type, author_id, revision, end_number, shot_number, shooter_number, score_str, score_int, set_fields) values
  ('c0000000-0000-0000-0000-00000000f021', pg_temp.id('R1'), pg_temp.id('D2'), 'RECORDED', pg_temp.id('E'), 1, 1, 1, 1, 'X', 10, array['score', 'shooter_number']),
  ('c0000000-0000-0000-0000-00000000f022', pg_temp.id('R1'), pg_temp.id('D2'), 'RECORDED', pg_temp.id('E'), 1, 1, 2, 1, '9', 9, array['score', 'shooter_number']),
  ('c0000000-0000-0000-0000-00000000f023', pg_temp.id('R2'), pg_temp.id('D3'), 'RECORDED', pg_temp.id('E'), 1, 1, 1, 1, '9', 9, array['score', 'shooter_number']);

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
    '{"p_round_event_id":"@EV1","p_id":"@RN","p_name":"Matrix New Round","p_date":"2026-01-01","p_format":"outdoor","p_bow_type":"recurve","p_distances":[{}],"p_shooter_event_id":"@SEV"}',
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
  ('add_round_shooter', '{"p_event_id":"@EV1","p_round_id":"@R1","p_shooter_number":3}', '{}'),
  ('add_round_owner', '{"p_round_id":"@R1","p_user_id":"@M"}', '{}'),
  ('leave_round', '{"p_event_id":"@EV1","p_round_id":"@R1"}', '{}'),
  ('assign_round_shooter', '{"p_event_id":"@EV1","p_round_id":"@R1","p_shooter_number":3,"p_user_id":"@A"}', '{}'),
  ('unassign_round_shooter', '{"p_event_id":"@EV1","p_round_id":"@R1","p_user_id":"@E"}', '{}'),
  ('create_team', '{"p_id":"@NT","p_name":"Matrix New Team"}', '{}'),
  ('rename_team', '{"p_team_id":"@TG","p_name":"Renamed Team"}', '{}'),
  ('delete_team', '{"p_team_id":"@TG"}', '{}'),
  ('issue_team_invite_code', '{"p_team_id":"@TN"}', '{}'),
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
    select format('events=%s revision=%s name=%s date=%s format=%s bow=%s disabled=%s',
      (select count(*) from round_events where round_id = r.id),
      r.revision, r.name, r.date, r.format, r.bow_type, (r.disabled_at is not null)::text)
    from rounds r where r.id = pg_temp.id(p_alias)
  ), 'round=absent')
$$;

create function pg_temp.st_distance(p_alias text) returns text
language sql stable
as $$
  select coalesce((
    select format('events=%s revision=%s distance=%s ends=%s arrows=%s face=%s marked=%s disabled=%s',
      (select count(*) from distance_events where distance_id = d.id),
      d.revision, coalesce(d.distance::text, '-'), d.total_ends, d.arrows_per_end, right(d.target_face_id::text, 4),
      d.is_marked::text, (d.disabled_at is not null)::text)
    from distances d where d.id = pg_temp.id(p_alias)
  ), 'distance=absent')
$$;

-- 作成系RPCは、対象が存在しない状態も件数として表す。
create function pg_temp.st_new_distance(p_alias text) returns text
language sql stable
as $$
  select format('distances=%s distance_events=%s revision=%s position=%s distance=%s ends=%s arrows=%s face=%s marked=%s',
    count(d.id),
    (select count(*) from distance_events where distance_id = pg_temp.id(p_alias)),
    coalesce(max(d.revision)::text, '-'), coalesce(max(d.position_key), '-'), coalesce(max(d.distance)::text, '-'),
    coalesce(max(d.total_ends)::text, '-'), coalesce(max(d.arrows_per_end)::text, '-'),
    coalesce(right(max(d.target_face_id::text), 4), '-'), coalesce(bool_or(d.is_marked)::text, '-'))
  from distances d where d.id = pg_temp.id(p_alias)
$$;

-- RPCの戻り値の要約。配列は要素ごとの理由（効いた要素はapplied）と、要素が持てば{効いた項目}と!効かなかった項目:理由を表す。
-- オブジェクトは効いたか、効いた項目、効かなかった項目と理由を表す。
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
            || coalesce('!' || (select string_agg((r ->> 'field') || ':' || (r ->> 'reason'), ',') from jsonb_array_elements(case when jsonb_typeof(e -> 'rejected_fields') = 'array' then e -> 'rejected_fields' else '[]' end) r), ''),
          ',' order by o)
        from jsonb_array_elements(p_returned::jsonb) with ordinality as t(e, o)
      ), '') || ']'
    else
      'ret=' || coalesce(p_returned::jsonb ->> 'reason', case when (p_returned::jsonb ->> 'applied')::boolean then 'applied' else 'none' end)
        || coalesce(' fields=' || (select string_agg(f, ',') from jsonb_array_elements_text(case when jsonb_typeof(p_returned::jsonb -> 'applied_fields') = 'array' then p_returned::jsonb -> 'applied_fields' else '[]' end) f), '')
        || coalesce(' rejected=' || (select string_agg((r ->> 'field') || ':' || (r ->> 'reason'), ',') from jsonb_array_elements(p_returned::jsonb -> 'rejected_fields') r), '')
  end
$$;

-- p_returned はRPCの戻り値。create_roundは、他の書き込みRPCと同じ形で判定結果を返す。
-- 距離は 位置:距離:Marked:エンド数x射数/エンド:的の末尾4桁:IDの末尾2桁 で表し、クライアント生成のIDが保存されることも見る。
create function pg_temp.st_create_round(p_returned text) returns text
language sql stable
as $$
  select format('%s round=[%s] rounds=%s round_events=%s owners=%s shooter_events=[%s] distances=%s distance_events=%s list=[%s]',
    pg_temp.res(p_returned),
    coalesce((select format('%s/%s/%s/%s', name, date, format, bow_type) from rounds where id = pg_temp.id('RN')), '-'),
    (select count(*) from rounds where id = pg_temp.id('RN')),
    (select count(*) from round_events where round_id = pg_temp.id('RN')),
    (select count(*) from round_owners u
      join round_shooters s on s.round_id = u.round_id and s.user_id = u.user_id and s.shooter_number = 1
      where u.round_id = pg_temp.id('RN') and u.user_id = pg_temp.id('E')),
    coalesce((
      select string_agg(
        format('%s/%s/%s/%s/%s@%s', h.type, h.shooter_number,
          (select alias from rpc_id where id = h.user_id), (select alias from rpc_id where id = h.event_id),
          (select alias from rpc_id where id = h.author_id), h.revision),
        ' ' order by h.shooter_number, h.revision)
      from round_shooter_events h where h.round_id = pg_temp.id('RN')
    ), ''),
    (select count(*) from distances where round_id = pg_temp.id('RN')),
    (select count(*) from distance_events where round_id = pg_temp.id('RN')),
    coalesce((
      select string_agg(
        format('%s:%s:%s:%sx%s:%s:%s', position_key, coalesce(distance::text, '-'), is_marked::text,
          total_ends, arrows_per_end, right(target_face_id::text, 4), right(id::text, 2)),
        ' ' order by position_key, id)
      from distances where round_id = pg_temp.id('RN')
    ), ''))
$$;

-- 矢は エンド#マスの番号:点数/s射手番号/revision[/cleared] で表す。
create function pg_temp.st_shots(p_alias text) returns text
language sql stable
as $$
  select format('events=%s shots=[%s]',
    (select count(*) from shot_events where distance_id = pg_temp.id(p_alias)),
    coalesce((
      select string_agg(
        format('%s#%s:%s/s%s/r%s%s', s.end_number, s.shot_number, s.score_str, s.shooter_number, s.revision,
          case when s.disabled_at is not null then '/cleared' else '' end),
        ' ' order by s.end_number, s.shot_number)
      from shots s
      where s.distance_id = pg_temp.id(p_alias)
    ), ''))
$$;

-- 利用者の別名。利用者が無いときは - にする。
create function pg_temp.alias_of(p_id uuid) returns text
language sql stable
as $$ select coalesce((select alias from rpc_id where id = p_id), '-') $$;

-- 所有者、射手(番号:利用者@版)、ラウンドの変更履歴の件数とrevision、射手の変更履歴(種類/番号/利用者/操作者@版)。
create function pg_temp.st_members(p_alias text) returns text
language sql stable
as $$
  select format('owners=[%s] shooters=[%s] events=%s revision=%s changes=[%s]',
    coalesce((select string_agg(pg_temp.alias_of(user_id), ' ' order by pg_temp.alias_of(user_id)) from round_owners where round_id = pg_temp.id(p_alias)), ''),
    coalesce((
      select string_agg(format('%s:%s@%s', shooter_number, pg_temp.alias_of(user_id), revision), ' ' order by shooter_number)
      from round_shooters where round_id = pg_temp.id(p_alias)
    ), ''),
    (select count(*) from round_events where round_id = pg_temp.id(p_alias)),
    (select revision from rounds where id = pg_temp.id(p_alias)),
    coalesce((
      select string_agg(format('%s/%s/%s/%s@%s', type, shooter_number, pg_temp.alias_of(user_id), pg_temp.alias_of(author_id), revision), ' ' order by shooter_number, revision)
      from round_shooter_events where round_id = pg_temp.id(p_alias)
    ), ''))
$$;

-- 応答の理由と、返ったrevision。
create function pg_temp.res_revision(p_returned text) returns text
language sql stable
as $$ select pg_temp.res(p_returned) || ' rev=' || coalesce(p_returned::jsonb ->> 'revision', '-') $$;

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
  select format('new_teams=%s ids=[%s] members=[%s]', count(distinct t.id),
    coalesce(string_agg(distinct pg_temp.alias_of(t.id), ' '), ''),
    coalesce(string_agg(format('%s:%s', pg_temp.alias_of(m.user_id), m.role), ' ' order by pg_temp.alias_of(m.user_id)), ''))
  from teams t left join team_members m on m.team_id = t.id
  where t.name = 'Matrix New Team'
$$;

-- create_teamの戻り値と対象のチーム。作る名前のチームの件数で、再送が別のチームを足していないことも見る。
create function pg_temp.st_created_team(p_alias text, p_returned text) returns text
language sql stable
as $$
  select format('ret=%s %s new_teams=%s', coalesce(pg_temp.alias_of(p_returned::uuid), '-'), pg_temp.st_team(p_alias),
    (select count(*) from teams where name in ('Matrix New Team', 'Resent New Team')))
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
  p_actor text, p_setup text, p_call text, p_repeat int, p_probe text, p_code_only boolean,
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
      result := case
        when p_code_only then 'error:[' || sqlstate || ']'
        else 'error:' || case when sqlstate like 'PT%' then '[' || sqlstate || ']' else '' end || sqlerrm
      end;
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
  rpc text, aspect text check (aspect in ('success', 'unauthorized', 'invalid', 'idempotent')), variant text,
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
  ('create_round', 'unauthorized', 'replay_of_others_event', null, pg_temp.q('create_round', '{"p_round_event_id":"c0000000-0000-0000-0000-00000000f001"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'event_id_of_update', pg_temp.q('update_round', '{"p_round_event_id":"@EV2","p_round_id":"@R1","p_changes":{"name":"Renamed"}}'), pg_temp.q('create_round', '{"p_round_event_id":"@EV2"}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'duplicate_distance_id', null, pg_temp.q('create_round', '{"p_distances":[{},{"distance_event_id":"@DEV2","position_key":"b"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'duplicate_distance_event_id', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","position_key":"b"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'success', 'duplicate_position_key', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","distance_event_id":"@DEV2"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'existing_distance_id', null, pg_temp.q('create_round', '{"p_distances":[{"id":"@D1"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'existing_distance_event_id', null, pg_temp.q('create_round', '{"p_distances":[{"distance_event_id":"c0000000-0000-0000-0000-00000000f011"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'distances_not_array', null, pg_temp.q('create_round', '{"p_distances":{"a":1}}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'invalid_distance_id', null, pg_temp.q('create_round', '{"p_distances":[{"id":"not-a-uuid"}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'fractional_total_ends', null, pg_temp.q('create_round', '{"p_distances":[{"total_ends":1.5}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'distance_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"distance":101}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'total_ends_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"total_ends":61}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'arrows_per_end_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{"arrows_per_end":13}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'second_distance_over_limit', null, pg_temp.q('create_round', '{"p_distances":[{},{"id":"@DN2","distance_event_id":"@DEV2","position_key":"b","distance":101}]}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'idempotent', 'replay', null, pg_temp.q('create_round'), 2, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'missing_shooter_event_id', null, pg_temp.q('create_round', '{"p_shooter_event_id":null}'), 1, 'select pg_temp.st_create_round($1)'),
  ('create_round', 'invalid', 'used_shooter_event_id', pg_temp.q('add_round_shooter', '{"p_event_id":"@EV2"}'), pg_temp.q('create_round', '{"p_shooter_event_id":"@EV2"}'), 1, 'select pg_temp.st_create_round($1)'),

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
  ('record_shots', 'invalid', 'shooter_not_in_round', null, pg_temp.q('record_shots', '{"p_shots":[{"shooter_number":9}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'batch_with_invalid_shooter', null, pg_temp.q('record_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","shot_number":2,"shooter_number":9}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'unknown_distance', null, pg_temp.q('record_shots', '{"p_shots":[{"distance_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'end_out_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"end_number":7}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'score_not_on_target', null, pg_temp.q('record_shots', '{"p_shots":[{"score_str":"Z","score_int":99}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'shot_number_out_of_range', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":7}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'distance_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2"}'), pg_temp.q('record_shots'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_score_str', null, pg_temp.q('record_shots', '{"p_shots":[{"score_str":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_score_int', null, pg_temp.q('record_shots', '{"p_shots":[{"score_int":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_end_number', null, pg_temp.q('record_shots', '{"p_shots":[{"end_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'shot_id_without_cell', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":null,"shot_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'missing_event_id', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_event_id":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'null_shooter', null, pg_temp.q('record_shots', '{"p_shots":[{"shooter_number":null}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'zero_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":0}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'negative_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":-1}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'invalid', 'fractional_shot_number', null, pg_temp.q('record_shots', '{"p_shots":[{"shot_number":1.5}]}'), 1, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),
  ('record_shots', 'idempotent', 'replay', null, pg_temp.q('record_shots'), 2, $$select pg_temp.st_shots('D1') || ' ' || pg_temp.res($1)$$),

  -- clear_shots
  ('clear_shots', 'success', 'single', null, pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'success', 'batch', null, pg_temp.q('clear_shots', '{"p_shots":[{},{"shot_event_id":"@EV2","shot_number":2}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'success', 'already_cleared', pg_temp.q('clear_shots', '{"p_shots":[{"shot_event_id":"@EV2"}]}'), pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'unauthorized', 'default', null, pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'unknown_distance', null, pg_temp.q('clear_shots', '{"p_shots":[{"distance_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'empty_cell', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_number":5}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'distance_disabled', pg_temp.q('disable_distance', '{"p_distance_event_id":"@EV2","p_distance_id":"@D2"}'), pg_temp.q('clear_shots'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'same_cell_of_other_distance', null, pg_temp.q('clear_shots', '{"p_shots":[{"distance_id":"@D1"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_shot_number', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_number":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_end_number', null, pg_temp.q('clear_shots', '{"p_shots":[{"end_number":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'shot_id_without_cell', null, pg_temp.q('clear_shots', '{"p_shots":[{"end_number":null,"shot_number":null,"shot_id":"@UNKNOWN"}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'invalid', 'missing_event_id', null, pg_temp.q('clear_shots', '{"p_shots":[{"shot_event_id":null}]}'), 1, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),
  ('clear_shots', 'idempotent', 'replay', null, pg_temp.q('clear_shots'), 2, $$select pg_temp.st_shots('D2') || ' ' || pg_temp.res($1)$$),

  -- 所有者・番号のRPCとチームのRPC
  ('add_round_owner', 'success', 'default', null, pg_temp.q('add_round_owner'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_owner', 'unauthorized', 'default', null, pg_temp.q('add_round_owner'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_owner', 'invalid', 'unknown_round', null, pg_temp.q('add_round_owner', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'success', 'default', null, pg_temp.q('leave_round'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'unauthorized', 'default', null, pg_temp.q('leave_round'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'invalid', 'unknown_round', null, pg_temp.q('leave_round', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('leave_round', 'invalid', 'missing_event_id', null, pg_temp.q('leave_round', '{"p_event_id":null}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('assign_round_shooter', 'success', 'default', null, pg_temp.q('assign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('assign_round_shooter', 'unauthorized', 'default', null, pg_temp.q('assign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('assign_round_shooter', 'invalid', 'unknown_round', null, pg_temp.q('assign_round_shooter', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('unassign_round_shooter', 'success', 'default', null, pg_temp.q('unassign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('unassign_round_shooter', 'unauthorized', 'default', null, pg_temp.q('unassign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('unassign_round_shooter', 'invalid', 'unknown_round', null, pg_temp.q('unassign_round_shooter', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('add_round_owner', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('add_round_owner'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('assign_round_shooter', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('assign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('unassign_round_shooter', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('unassign_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('add_round_owner', 'invalid', 'former_teammate', null, pg_temp.q('add_round_owner', '{"p_user_id":"@F"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_owner', 'idempotent', 'existing_owner', null, pg_temp.q('add_round_owner', '{"p_user_id":"@A"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('assign_round_shooter', 'invalid', 'not_owner', null, pg_temp.q('assign_round_shooter', '{"p_user_id":"@M"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('assign_round_shooter', 'idempotent', 'replay', null, pg_temp.q('assign_round_shooter'), 2, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('unassign_round_shooter', 'idempotent', 'replay', null, pg_temp.q('unassign_round_shooter'), 2, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res_revision($1)$$),
  ('create_team', 'success', 'default', null, pg_temp.q('create_team'), 1, $$select pg_temp.st_new_team()$$),
  ('create_team', 'unauthorized', 'default', null, pg_temp.q('create_team'), 1, $$select pg_temp.st_new_team()$$),
  ('create_team', 'unauthorized', 'others_team', null, pg_temp.q('create_team', '{"p_id":"@TG"}'), 1, $$select pg_temp.st_created_team('TG', $1)$$),
  ('create_team', 'idempotent', 'replay_renamed', pg_temp.q('create_team'), pg_temp.q('create_team', '{"p_name":"Resent New Team"}'), 1, $$select pg_temp.st_created_team('NT', $1)$$),
  ('create_team', 'idempotent', 'existing_team_of_member', null, pg_temp.q('create_team', '{"p_id":"@TG"}'), 1, $$select pg_temp.st_created_team('TG', $1)$$),
  ('join_team', 'success', 'default', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG') || ' ret=' || pg_temp.alias_of($1::uuid)$$),
  ('join_team', 'unauthorized', 'default', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('join_team', 'idempotent', 'member', null, pg_temp.q('join_team'), 1, $$select pg_temp.st_team('TG') || ' ret=' || pg_temp.alias_of($1::uuid)$$),
  ('join_team', 'invalid', 'unknown_code', null, pg_temp.q('join_team', '{"p_invite_code":"NoSuchInviteCode"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'success', 'default', null, pg_temp.q('rename_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'unauthorized', 'default', null, pg_temp.q('rename_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team', 'success', 'default', null, pg_temp.q('delete_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team', 'unauthorized', 'default', null, pg_temp.q('delete_team'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team_invite_code', 'success', 'default', null, pg_temp.q('delete_team_invite_code'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team_invite_code', 'unauthorized', 'default', null, pg_temp.q('delete_team_invite_code'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'success', 'default', null, pg_temp.q('set_team_member_role'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'unauthorized', 'default', null, pg_temp.q('set_team_member_role'), 1, $$select pg_temp.st_team('TG')$$),
  ('issue_team_invite_code', 'success', 'default', null, pg_temp.q('issue_team_invite_code'), 1, $$select pg_temp.st_team('TN') || ' returned=' || coalesce((select (code = $1)::text from team_invites where team_id = pg_temp.id('TN')), '-')$$),
  ('issue_team_invite_code', 'unauthorized', 'default', null, pg_temp.q('issue_team_invite_code'), 1, $$select pg_temp.st_team('TN') || ' returned=' || coalesce((select (code = $1)::text from team_invites where team_id = pg_temp.id('TN')), '-')$$),
  ('remove_team_member', 'success', 'default', null, pg_temp.q('remove_team_member'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'unauthorized', 'default', null, pg_temp.q('remove_team_member'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'success', 'self_admin', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TR"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'success', 'self_member', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TMB"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'unauthorized', 'self_outsider', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TOUT"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'invalid', 'non_member', null, pg_temp.q('remove_team_member', '{"p_user_id":"@TOUT"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'non_member_admin', null, pg_temp.q('set_team_member_role', '{"p_user_id":"@TOUT","p_role":"admin"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'non_member_unknown_role', null, pg_temp.q('set_team_member_role', '{"p_user_id":"@TOUT","p_role":"representative"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'unknown_role', null, pg_temp.q('set_team_member_role', '{"p_role":"representative"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'owner_role', null, pg_temp.q('set_team_member_role', '{"p_role":"owner"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('issue_team_invite_code', 'invalid', 'code_exists', null, pg_temp.q('issue_team_invite_code', '{"p_team_id":"@TG"}'), 1, $$select pg_temp.st_team('TG')$$),
  ('create_team', 'invalid', 'null_p_id', null, pg_temp.q('create_team', '{"p_id":null}'), 1, $$select pg_temp.st_new_team()$$),
  ('create_team', 'invalid', 'null_p_name', null, pg_temp.q('create_team', '{"p_name":null}'), 1, $$select pg_temp.st_new_team()$$),
  ('rename_team', 'invalid', 'null_p_team_id', null, pg_temp.q('rename_team', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('rename_team', 'invalid', 'null_p_name', null, pg_temp.q('rename_team', '{"p_name":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('delete_team', 'invalid', 'null_p_team_id', null, pg_temp.q('delete_team', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('issue_team_invite_code', 'invalid', 'null_p_team_id', null, pg_temp.q('issue_team_invite_code', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TN')$$),
  ('delete_team_invite_code', 'invalid', 'null_p_team_id', null, pg_temp.q('delete_team_invite_code', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('join_team', 'invalid', 'null_p_invite_code', null, pg_temp.q('join_team', '{"p_invite_code":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'invalid', 'null_p_team_id', null, pg_temp.q('remove_team_member', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('remove_team_member', 'invalid', 'null_p_user_id', null, pg_temp.q('remove_team_member', '{"p_user_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'null_p_team_id', null, pg_temp.q('set_team_member_role', '{"p_team_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'null_p_user_id', null, pg_temp.q('set_team_member_role', '{"p_user_id":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('set_team_member_role', 'invalid', 'null_p_role', null, pg_temp.q('set_team_member_role', '{"p_role":null}'), 1, $$select pg_temp.st_team('TG')$$),
  ('create_team', 'invalid', 'empty_name', null, pg_temp.q('create_team', '{"p_name":""}'), 1, $$select format('empty_teams=%s', (select count(*) from teams where name = ''))$$),
  ('rename_team', 'invalid', 'empty_name', null, pg_temp.q('rename_team', '{"p_name":""}'), 1, $$select pg_temp.st_team('TG')$$),

  -- add_round_shooter
  ('add_round_shooter', 'success', 'default', null, pg_temp.q('add_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'success', 'existing_number', null, pg_temp.q('add_round_shooter', '{"p_shooter_number":2}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'unauthorized', 'default', null, pg_temp.q('add_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'invalid', 'unknown_round', null, pg_temp.q('add_round_shooter', '{"p_round_id":"@UNKNOWN"}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'invalid', 'round_disabled', $$select pg_temp.sole_owner('R1'); $$ || pg_temp.q('disable_round', '{"p_round_event_id":"@EV2"}'), pg_temp.q('add_round_shooter'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'invalid', 'zero_number', null, pg_temp.q('add_round_shooter', '{"p_shooter_number":0}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'idempotent', 'replay', null, pg_temp.q('add_round_shooter'), 2, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),
  ('add_round_shooter', 'invalid', 'missing_event_id', null, pg_temp.q('add_round_shooter', '{"p_event_id":null}'), 1, $$select pg_temp.st_members('R1') || ' ' || pg_temp.res($1)$$),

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
  ('save_round_as_preset', 'idempotent', 'duplicate_save', null, pg_temp.q('save_round_as_preset'), 2, $$select pg_temp.st_preset('Matrix Preset')$$);

-- ============================================================
-- 期待値表: RPC × 観点 × 変種 × アクター
-- ============================================================
-- 実測は、この表の行ごとに呼び出し表の変種をそのアクターで実行して得る。
-- 結果が 'error:' で始まる行は、拒否されたことと、その理由をメッセージで固定する。
-- 拒否された行の状態が変化していないことも、状態の列で固定する。

create temp table rpc_expected (
  rpc text, aspect text check (aspect in ('success', 'unauthorized', 'invalid', 'idempotent')), variant text,
  actor text references rpc_actor, result text not null, state text not null,
  primary key (rpc, aspect, variant, actor)
);

insert into rpc_expected (rpc, aspect, variant, actor, result, state) values
  ('create_round', 'success', 'default', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40]'),
  ('create_round', 'success', 'field_unmarked', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/field/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=1 distance_events=1 list=[a:-:false:6x6:0001:40]'),
  ('create_round', 'success', 'empty_distances', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=0 distance_events=0 list=[]'),
  ('create_round', 'success', 'multi_distances', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=2 distance_events=2 list=[a:70:true:6x6:0001:40 b:50:true:6x6:0001:41]'),
  ('create_round', 'success', 'name_50_chars', 'number_owner', 'ok', 'ret=applied round=[aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40]'),
  ('create_round', 'success', 'at_limit', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=1 distance_events=1 list=[a:100:true:60x12:0001:40]'),
  ('create_round', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'error:[PT422]Unmarkedの距離はフィールド種別でのみ使用できます。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_format', 'number_owner', 'error:[PT422]種別が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_bow_type', 'number_owner', 'error:[PT422]弓種が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'name_51_chars', 'number_owner', 'error:[PT422]ラウンドの指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_name', 'number_owner', 'error:[PT422]ラウンドの指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_date', 'number_owner', 'error:[PT422]ラウンドの指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_format', 'number_owner', 'error:[PT422]ラウンドの指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_bow_type', 'number_owner', 'error:[PT422]ラウンドの指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_target_face', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_position_key', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'marked_without_distance', 'number_owner', 'error:[PT422]Markedの距離には距離(m)が必要です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]指定された的が存在しません。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'missing_shooter_event_id', 'number_owner', 'error:[PT422]', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'used_shooter_event_id', 'number_owner', 'error:[PT422]', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'existing_round_id', 'number_owner', 'error:[PT422]既に存在するラウンドIDです。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('create_round', 'unauthorized', 'replay_of_others_event', 'numberless_owner', 'error:[PT403]このラウンドを作成した操作ではありません。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'unauthorized', 'replay_of_others_event', 'reader', 'error:[PT403]このラウンドを作成した操作ではありません。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'event_id_of_update', 'number_owner', 'error:[PT422]イベントIDが作成以外の操作で使われています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'duplicate_distance_id', 'number_owner', 'error:[PT422]距離のID・イベントIDが重複しています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'duplicate_distance_event_id', 'number_owner', 'error:[PT422]距離のID・イベントIDが重複しています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'success', 'duplicate_position_key', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=2 distance_events=2 list=[a:70:true:6x6:0001:40 a:70:true:6x6:0001:41]'),
  ('create_round', 'invalid', 'existing_distance_id', 'number_owner', 'error:[PT422]既に存在する距離IDです。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'existing_distance_event_id', 'number_owner', 'error:[PT422]既に使われている距離のイベントIDです。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'distances_not_array', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'invalid_distance_id', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'fractional_total_ends', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'invalid', 'second_distance_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'ret=- round=[-] rounds=0 round_events=0 owners=0 shooter_events=[] distances=0 distance_events=0 list=[]'),
  ('create_round', 'idempotent', 'replay', 'number_owner', 'ok', 'ret=applied round=[Matrix New Round/2026-01-01/outdoor/recurve] rounds=1 round_events=1 owners=1 shooter_events=[CREATED/1/E/SEV/E@1] distances=1 distance_events=1 list=[a:70:true:6x6:0001:40]'),

  ('update_round', 'success', 'default', 'number_owner', 'ok', 'events=2 revision=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'success', 'default', 'numberless_owner', 'ok', 'events=2 revision=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'success', 'status', 'number_owner', 'ok', 'events=2 revision=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false status=completed ret=applied fields=status'),
  ('update_round', 'success', 'status', 'numberless_owner', 'ok', 'events=2 revision=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false status=completed ret=applied fields=status'),
  ('update_round', 'success', 'name_only', 'number_owner', 'ok', 'events=2 revision=2 name=Only Name date=2026-01-01 format=outdoor bow=recurve disabled=false ret=applied fields=name'),
  ('update_round', 'success', 'field_with_unmarked', 'number_owner', 'ok', 'events=2 revision=2 name=Field Renamed date=2026-01-01 format=field bow=barebow disabled=false ret=applied fields=name,format,bow_type'),
  ('update_round', 'success', 'unmarked_resolved', 'number_owner', 'ok', 'events=2 revision=2 name=Outdoor Renamed date=2026-01-01 format=outdoor bow=recurve disabled=false ret=applied fields=name,format,bow_type'),
  ('update_round', 'success', 'partial_invariant', 'number_owner', 'ok', 'events=2 revision=2 name=Partly Renamed date=2026-01-01 format=field bow=recurve disabled=false ret=applied fields=name rejected=format:INVARIANT'),
  ('update_round', 'unauthorized', 'default', 'reader', 'error:[PT403]このラウンドを編集する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'unauthorized', 'default', 'numberless_teammate', 'error:[PT403]このラウンドを編集する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'unmarked_remains', 'number_owner', 'ok', 'events=1 revision=1 name=Matrix Field date=2026-01-01 format=field bow=recurve disabled=false ret=none rejected=format:INVARIANT'),
  ('update_round', 'invalid', 'round_disabled', 'number_owner', 'ok', 'events=2 revision=2 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=true ret=DISABLED'),
  ('update_round', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]このラウンドを編集する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_format', 'number_owner', 'error:[PT422]種別が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_bow_type', 'number_owner', 'error:[PT422]弓種が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'name_51_chars', 'number_owner', 'error:[PT422]ラウンド名が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_name', 'number_owner', 'error:[PT422]ラウンド名が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_date', 'number_owner', 'error:[PT422]実施日が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_format', 'number_owner', 'error:[PT422]種別が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'missing_bow_type', 'number_owner', 'error:[PT422]弓種が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'invalid_date', 'number_owner', 'error:[PT422]実施日が不正です。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'unknown_key', 'number_owner', 'error:[PT422]設定の変更に未知の項目が含まれています。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'invalid', 'empty_changes', 'number_owner', 'error:[PT422]設定の変更はキーを持つオブジェクトで指定してください。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false ret=-'),
  ('update_round', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 revision=2 name=Renamed Round date=2026-02-02 format=indoor bow=compound disabled=false ret=applied fields=name,date,format,bow_type'),
  ('update_round', 'idempotent', 'replay_partial', 'number_owner', 'ok', 'events=2 revision=2 name=Partly Renamed date=2026-01-01 format=field bow=recurve disabled=false ret=applied fields=name rejected=format:REJECTED'),

  ('create_distance', 'success', 'default', 'number_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true ret=applied'),
  ('create_distance', 'success', 'default', 'numberless_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true ret=applied'),
  ('create_distance', 'success', 'unmarked_in_field', 'number_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=c distance=- ends=4 arrows=3 face=0002 marked=false ret=applied'),
  ('create_distance', 'success', 'at_limit', 'number_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=c distance=100 ends=60 arrows=12 face=0002 marked=true ret=applied'),
  ('create_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]このラウンドに距離を追加する権限がありません。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'unauthorized', 'over_limit', 'reader', 'error:[PT403]このラウンドに距離を追加する権限がありません。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'ok', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=INVARIANT'),
  ('create_distance', 'invalid', 'round_disabled', 'number_owner', 'ok', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=DISABLED'),
  ('create_distance', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]このラウンドに距離を追加する権限がありません。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'missing_target_face', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'missing_position_key', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'marked_without_distance', 'number_owner', 'error:[PT422]Markedの距離には距離(m)が必要です。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]距離の指定が不正です。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]指定された的が存在しません。', 'distances=0 distance_events=0 revision=- position=- distance=- ends=- arrows=- face=- marked=- ret=-'),
  ('create_distance', 'invalid', 'existing_distance_id', 'number_owner', 'error:[PT422]既に存在する距離IDです。', 'distances=1 distance_events=1 revision=1 position=a distance=70 ends=6 arrows=6 face=0001 marked=true ret=-'),
  ('create_distance', 'success', 'duplicate_position_key', 'number_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=a distance=30 ends=4 arrows=3 face=0002 marked=true ret=applied'),
  ('create_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'distances=1 distance_events=1 revision=1 position=c distance=30 ends=4 arrows=3 face=0002 marked=true ret=applied'),

  ('update_distance', 'success', 'default', 'number_owner', 'ok', 'events=2 revision=2 distance=55 ends=3 arrows=3 face=0002 marked=true disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'success', 'default', 'numberless_owner', 'ok', 'events=2 revision=2 distance=55 ends=3 arrows=3 face=0002 marked=true disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'success', 'distance_only', 'number_owner', 'ok', 'events=2 revision=2 distance=40 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=distance'),
  ('update_distance', 'success', 'config_only', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=3 arrows=3 face=0002 marked=true disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'field_marked_to_unmarked', 'number_owner', 'ok', 'events=2 revision=2 distance=- ends=4 arrows=3 face=0002 marked=false disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'with_shots_distance_only', 'number_owner', 'ok', 'events=2 revision=2 distance=40 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=distance'),
  ('update_distance', 'success', 'with_shots_config_fits', 'number_owner', 'ok', 'events=2 revision=2 distance=50 ends=4 arrows=6 face=0002 marked=true disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'with_shots_unmarked_to_marked', 'number_owner', 'ok', 'events=3 revision=3 distance=60 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=is_marked'),
  ('update_distance', 'success', 'with_shots_unmarked_stays', 'number_owner', 'ok', 'events=2 revision=2 distance=45 ends=6 arrows=6 face=0001 marked=false disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'marked_with_distance_same_save', 'number_owner', 'ok', 'events=2 revision=2 distance=60 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=is_marked,distance'),
  ('update_distance', 'success', 'partial_config_unfit', 'number_owner', 'ok', 'events=2 revision=2 distance=45 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=distance rejected=config:UNFIT'),
  ('update_distance', 'success', 'at_limit_config', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=60 arrows=12 face=0002 marked=true disabled=false ret=applied fields=config'),
  ('update_distance', 'success', 'at_limit_distance', 'number_owner', 'ok', 'events=2 revision=2 distance=100 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=distance'),
  ('update_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]この距離を編集する権限がありません。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'unauthorized', 'over_limit', 'reader', 'error:[PT403]この距離を編集する権限がありません。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'unmarked_in_outdoor', 'number_owner', 'ok', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=none rejected=is_marked:INVARIANT'),
  ('update_distance', 'invalid', 'marked_distance_cleared', 'number_owner', 'ok', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=none rejected=distance:INVARIANT'),
  ('update_distance', 'invalid', 'with_shots_arrows_unfit', 'number_owner', 'ok', 'events=1 revision=1 distance=50 ends=6 arrows=6 face=0001 marked=true disabled=false ret=none rejected=config:UNFIT'),
  ('update_distance', 'invalid', 'with_shots_ends_unfit', 'number_owner', 'ok', 'events=1 revision=1 distance=50 ends=6 arrows=6 face=0001 marked=true disabled=false ret=none rejected=config:UNFIT'),
  ('update_distance', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=true ret=DISABLED'),
  ('update_distance', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=MISSING'),
  ('update_distance', 'invalid', 'missing_is_marked', 'number_owner', 'error:[PT422]Marked/Unmarkedが不正です。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'marked_with_unset_distance', 'number_owner', 'error:[PT422]Markedにする変更と距離(m)の未設定を同時に指定できません。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_missing_target_face', 'number_owner', 'error:[PT422]構成は的・エンド数・矢数の3項目で指定してください。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_target_face_null', 'number_owner', 'error:[PT422]構成の値が不正です。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'total_ends_zero', 'number_owner', 'error:[PT422]構成の値が不正です。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'unknown_target_face', 'number_owner', 'error:[PT422]指定された的が存在しません。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'distance_zero', 'number_owner', 'error:[PT422]距離(m)が不正です。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_total_ends_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'config_arrows_per_end_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'unknown_key', 'number_owner', 'error:[PT422]距離の変更に未知の項目が含まれています。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'invalid', 'empty_changes', 'number_owner', 'error:[PT422]距離の変更はキーを持つオブジェクトで指定してください。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('update_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 revision=2 distance=55 ends=3 arrows=3 face=0002 marked=true disabled=false ret=applied fields=distance,config'),
  ('update_distance', 'idempotent', 'replay_partial', 'number_owner', 'ok', 'events=2 revision=2 distance=45 ends=6 arrows=6 face=0001 marked=true disabled=false ret=applied fields=distance rejected=config:REJECTED'),

  ('disable_round', 'success', 'sole_number_owner', 'number_owner', 'ok', 'events=2 revision=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve disabled=true'),
  ('disable_round', 'success', 'sole_numberless_owner', 'numberless_owner', 'ok', 'events=2 revision=2 name=Matrix Sole Numberless date=2026-01-01 format=outdoor bow=recurve disabled=true'),
  ('disable_round', 'unauthorized', 'other_owners', 'number_owner', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'numberless_owner', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'reader', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'unauthorized', 'other_owners', 'numberless_teammate', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Outdoor date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'unauthorized', 'sole_owner', 'reader', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'invalid', 'unknown_round', 'number_owner', 'error:[PT403]このラウンドを削除する権限がありません。', 'events=1 revision=1 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve disabled=false'),
  ('disable_round', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 revision=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve disabled=true'),
  ('disable_round', 'idempotent', 'already_disabled', 'number_owner', 'ok', 'events=2 revision=2 name=Matrix Sole Number date=2026-01-01 format=outdoor bow=recurve disabled=true'),

  ('disable_distance', 'success', 'default', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=true ret=applied'),
  ('disable_distance', 'success', 'default', 'numberless_owner', 'ok', 'events=2 revision=2 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=true ret=applied'),
  ('disable_distance', 'unauthorized', 'default', 'reader', 'error:[PT403]この距離を削除する権限がありません。', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=-'),
  ('disable_distance', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=1 revision=1 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=false ret=MISSING'),
  ('disable_distance', 'idempotent', 'replay', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=true ret=applied'),
  ('disable_distance', 'idempotent', 'already_disabled', 'number_owner', 'ok', 'events=2 revision=2 distance=70 ends=6 arrows=6 face=0001 marked=true disabled=true ret=DISABLED'),

  ('record_shots', 'success', 'single', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('record_shots', 'success', 'single', 'numberless_owner', 'ok', 'events=1 shots=[1#1:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('record_shots', 'success', 'reassign_shooter', 'number_owner', 'ok', 'events=3 shots=[1#1:9/s2/r2 1#2:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('record_shots', 'success', 'reassign_shooter', 'numberless_owner', 'ok', 'events=3 shots=[1#1:9/s2/r2 1#2:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('record_shots', 'success', 'batch_overwrite_and_proxy', 'number_owner', 'ok', 'events=5 shots=[1#1:9/s1/r2 1#2:9/s1/r1 2#1:7/s1/r1 2#2:5/s2/r1] ret=[applied{score,shooter_number},applied{score,shooter_number},applied{score,shooter_number}]'),
  ('record_shots', 'success', 'batch_partial_unfit', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1/r1] ret=[applied{score,shooter_number},UNFIT]'),
  ('record_shots', 'success', 'last_cell_of_range', 'number_owner', 'ok', 'events=1 shots=[6#6:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('record_shots', 'success', 'same_cell_later_event_wins', 'number_owner', 'ok', 'events=2 shots=[1#1:7/s1/r2] ret=[applied{score,shooter_number},applied{score,shooter_number}]'),
  ('record_shots', 'unauthorized', 'default', 'reader', 'error:[PT403]この距離に矢を記録する権限がありません。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'shooter_not_in_round', 'number_owner', 'error:[PT403]指定された射手はこのラウンドの射手ではありません。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'batch_with_invalid_shooter', 'number_owner', 'error:[PT403]指定された射手はこのラウンドの射手ではありません。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=0 shots=[] ret=[MISSING]'),
  ('record_shots', 'invalid', 'end_out_of_range', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'score_not_on_target', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'shot_number_out_of_range', 'number_owner', 'ok', 'events=0 shots=[] ret=[UNFIT]'),
  ('record_shots', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=0 shots=[] ret=[DISABLED]'),
  ('record_shots', 'invalid', 'missing_score_str', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_score_int', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_end_number', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_shot_number', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'shot_id_without_cell', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'null_shooter', 'number_owner', 'error:[PT422]射手の番号が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'zero_shot_number', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'negative_shot_number', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'invalid', 'fractional_shot_number', 'number_owner', 'error:[PT422]矢の記録の指定が不正です。', 'events=0 shots=[] ret=-'),
  ('record_shots', 'idempotent', 'replay', 'number_owner', 'ok', 'events=1 shots=[1#1:9/s1/r1] ret=[applied{score,shooter_number}]'),
  ('clear_shots', 'success', 'single', 'number_owner', 'ok', 'events=3 shots=[1#1:X/s1/r2/cleared 1#2:9/s1/r1] ret=[applied]'),
  ('clear_shots', 'success', 'single', 'numberless_owner', 'ok', 'events=3 shots=[1#1:X/s1/r2/cleared 1#2:9/s1/r1] ret=[applied]'),
  ('clear_shots', 'success', 'batch', 'number_owner', 'ok', 'events=4 shots=[1#1:X/s1/r2/cleared 1#2:9/s1/r2/cleared] ret=[applied,applied]'),
  ('clear_shots', 'success', 'already_cleared', 'number_owner', 'ok', 'events=3 shots=[1#1:X/s1/r2/cleared 1#2:9/s1/r1] ret=[DISABLED]'),
  ('clear_shots', 'unauthorized', 'default', 'reader', 'error:[PT403]この距離の矢を取り消す権限がありません。', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=-'),
  ('clear_shots', 'invalid', 'unknown_distance', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'empty_cell', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'distance_disabled', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=[DISABLED]'),
  ('clear_shots', 'invalid', 'same_cell_of_other_distance', 'number_owner', 'ok', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=[MISSING]'),
  ('clear_shots', 'invalid', 'missing_shot_number', 'number_owner', 'error:[PT422]矢の取り消しの指定が不正です。', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=-'),
  ('clear_shots', 'invalid', 'missing_end_number', 'number_owner', 'error:[PT422]矢の取り消しの指定が不正です。', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=-'),
  ('clear_shots', 'invalid', 'shot_id_without_cell', 'number_owner', 'error:[PT422]矢の取り消しの指定が不正です。', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=-'),
  ('clear_shots', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]矢の取り消しの指定が不正です。', 'events=2 shots=[1#1:X/s1/r1 1#2:9/s1/r1] ret=-'),
  ('clear_shots', 'idempotent', 'replay', 'number_owner', 'ok', 'events=3 shots=[1#1:X/s1/r2/cleared 1#2:9/s1/r1] ret=[applied]'),

  ('add_round_owner', 'success', 'default', 'number_owner', 'ok', 'owners=[A E M] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('leave_round', 'success', 'default', 'number_owner', 'ok', 'owners=[A] shooters=[1:-@2 2:-@1] events=1 revision=1 changes=[UPDATED/1/-/E@2] ret=applied'),
  ('assign_round_shooter', 'success', 'default', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:A@1] events=1 revision=1 changes=[CREATED/3/A/E@1] ret=applied rev=1'),
  ('unassign_round_shooter', 'success', 'default', 'number_owner', 'ok', 'owners=[A E] shooters=[1:-@2 2:-@1] events=1 revision=1 changes=[UPDATED/1/-/E@2] ret=applied rev=2'),
  ('add_round_owner', 'success', 'default', 'numberless_owner', 'ok', 'owners=[A E M] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('leave_round', 'success', 'default', 'numberless_owner', 'ok', 'owners=[E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('assign_round_shooter', 'success', 'default', 'numberless_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:A@1] events=1 revision=1 changes=[CREATED/3/A/A@1] ret=applied rev=1'),
  ('unassign_round_shooter', 'success', 'default', 'numberless_owner', 'ok', 'owners=[A E] shooters=[1:-@2 2:-@1] events=1 revision=1 changes=[UPDATED/1/-/A@2] ret=applied rev=2'),
  ('add_round_owner', 'unauthorized', 'default', 'reader', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('add_round_owner', 'unauthorized', 'default', 'numberless_teammate', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('leave_round', 'unauthorized', 'default', 'reader', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('assign_round_shooter', 'unauthorized', 'default', 'reader', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=- rev=-'),
  ('unassign_round_shooter', 'unauthorized', 'default', 'reader', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=- rev=-'),
  ('add_round_owner', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=MISSING'),
  ('leave_round', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=MISSING'),
  ('leave_round', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('assign_round_shooter', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=MISSING rev=-'),
  ('unassign_round_shooter', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=MISSING rev=-'),
  ('add_round_owner', 'invalid', 'round_disabled', 'number_owner', 'ok', 'owners=[E] shooters=[1:E@1 2:-@1] events=2 revision=2 changes=[] ret=DISABLED'),
  ('assign_round_shooter', 'invalid', 'round_disabled', 'number_owner', 'ok', 'owners=[E] shooters=[1:E@1 2:-@1] events=2 revision=2 changes=[] ret=DISABLED rev=-'),
  ('unassign_round_shooter', 'invalid', 'round_disabled', 'number_owner', 'ok', 'owners=[E] shooters=[1:E@1 2:-@1] events=2 revision=2 changes=[] ret=DISABLED rev=-'),
  ('add_round_owner', 'invalid', 'former_teammate', 'number_owner', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('add_round_owner', 'idempotent', 'existing_owner', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('assign_round_shooter', 'invalid', 'not_owner', 'number_owner', 'error:[PT403]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=- rev=-'),
  ('assign_round_shooter', 'idempotent', 'replay', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:A@1] events=1 revision=1 changes=[CREATED/3/A/E@1] ret=applied rev=1'),
  ('unassign_round_shooter', 'idempotent', 'replay', 'number_owner', 'ok', 'owners=[A E] shooters=[1:-@2 2:-@1] events=1 revision=1 changes=[UPDATED/1/-/E@2] ret=applied rev=2'),
  ('create_team', 'success', 'default', 'team_admin', 'ok', 'new_teams=1 ids=[NT] members=[TR:admin]'),
  ('create_team', 'success', 'default', 'team_member', 'ok', 'new_teams=1 ids=[NT] members=[TMB:admin]'),
  ('create_team', 'success', 'default', 'outsider', 'ok', 'new_teams=1 ids=[NT] members=[TOUT:admin]'),
  ('create_team', 'unauthorized', 'default', 'nameless', 'error:[PT403]', 'new_teams=0 ids=[] members=[]'),
  ('create_team', 'unauthorized', 'others_team', 'outsider', 'error:[PT403]', 'ret=- name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original new_teams=0'),
  ('create_team', 'idempotent', 'replay_renamed', 'team_admin', 'ok', 'ret=NT name=Matrix New Team members=[TR:admin@new] code=none new_teams=1'),
  ('create_team', 'idempotent', 'existing_team_of_member', 'team_member', 'ok', 'ret=TG name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original new_teams=0'),
  ('join_team', 'success', 'default', 'outsider', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TOUT:member@new TR:admin@old TR2:admin@old] code=original ret=TG'),
  ('join_team', 'unauthorized', 'default', 'nameless', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('join_team', 'idempotent', 'member', 'team_member', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original ret=TG'),
  ('join_team', 'invalid', 'unknown_code', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'success', 'default', 'team_admin', 'ok', 'name=Renamed Team members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team', 'success', 'default', 'team_admin', 'ok', 'name=- members=[] code=none'),
  ('delete_team', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team_invite_code', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=none'),
  ('delete_team_invite_code', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team_invite_code', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:admin@new TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('issue_team_invite_code', 'success', 'default', 'team_admin', 'ok', 'name=No Code members=[TMB:member@old TR:admin@old] code=new returned=true'),
  ('issue_team_invite_code', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=No Code members=[TMB:member@old TR:admin@old] code=none returned=-'),
  ('issue_team_invite_code', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=No Code members=[TMB:member@old TR:admin@old] code=none returned=-'),
  ('remove_team_member', 'success', 'default', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'default', 'team_member', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'default', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'success', 'self_admin', 'team_admin', 'ok', 'name=Target members=[TMB:member@old TMB2:member@old TR2:admin@old] code=original'),
  ('remove_team_member', 'success', 'self_member', 'team_member', 'ok', 'name=Target members=[TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'unauthorized', 'self_outsider', 'outsider', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'invalid', 'non_member', 'team_admin', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'non_member_admin', 'team_admin', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'non_member_unknown_role', 'team_admin', 'error:[PT403]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'unknown_role', 'team_admin', 'error:[23514]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'owner_role', 'team_admin', 'error:[23514]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('issue_team_invite_code', 'invalid', 'code_exists', 'team_admin', 'error:[23505]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('create_team', 'invalid', 'null_p_id', 'team_admin', 'error:[PT422]', 'new_teams=0 ids=[] members=[]'),
  ('create_team', 'invalid', 'null_p_name', 'team_admin', 'error:[PT422]', 'new_teams=0 ids=[] members=[]'),
  ('rename_team', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('rename_team', 'invalid', 'null_p_name', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('delete_team', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('issue_team_invite_code', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=No Code members=[TMB:member@old TR:admin@old] code=none'),
  ('delete_team_invite_code', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('join_team', 'invalid', 'null_p_invite_code', 'outsider', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('remove_team_member', 'invalid', 'null_p_user_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'null_p_team_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'null_p_user_id', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('set_team_member_role', 'invalid', 'null_p_role', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),
  ('create_team', 'invalid', 'empty_name', 'team_admin', 'error:[PT422]', 'empty_teams=0'),
  ('rename_team', 'invalid', 'empty_name', 'team_admin', 'error:[PT422]', 'name=Target members=[TMB:member@old TMB2:member@old TR:admin@old TR2:admin@old] code=original'),

  ('add_round_shooter', 'success', 'default', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:-@1] events=1 revision=1 changes=[CREATED/3/-/E@1] ret=applied'),
  ('add_round_shooter', 'success', 'existing_number', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('add_round_shooter', 'success', 'default', 'numberless_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:-@1] events=1 revision=1 changes=[CREATED/3/-/A@1] ret=applied'),
  ('add_round_shooter', 'success', 'existing_number', 'numberless_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=applied'),
  ('add_round_shooter', 'unauthorized', 'default', 'reader', 'error:[PT403]このラウンドに射手を追加する権限がありません。', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('add_round_shooter', 'invalid', 'unknown_round', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=MISSING'),
  ('add_round_shooter', 'invalid', 'round_disabled', 'number_owner', 'ok', 'owners=[E] shooters=[1:E@1 2:-@1] events=2 revision=2 changes=[] ret=DISABLED'),
  ('add_round_shooter', 'invalid', 'zero_number', 'number_owner', 'error:[PT422]射手の番号が不正です。', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),
  ('add_round_shooter', 'idempotent', 'replay', 'number_owner', 'ok', 'owners=[A E] shooters=[1:E@1 2:-@1 3:-@1] events=1 revision=1 changes=[CREATED/3/-/E@1] ret=applied'),
  ('add_round_shooter', 'invalid', 'missing_event_id', 'number_owner', 'error:[PT422]', 'owners=[A E] shooters=[1:E@1 2:-@1] events=1 revision=1 changes=[] ret=-'),

  ('save_round_as_preset', 'success', 'default', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'default', 'numberless_owner', 'ok', 'presets=1 owner=numberless_owner format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'default', 'reader', 'ok', 'presets=1 owner=reader format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'name_50_chars', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=2 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]'),
  ('save_round_as_preset', 'success', 'at_limit', 'number_owner', 'ok', 'presets=1 owner=number_owner format=field bow=compound distance_rows=1 distances=[a:100:true:60x12:0001]'),
  ('save_round_as_preset', 'invalid', 'name_51_chars', 'number_owner', 'error:new row for relation "preset_rounds" violates check constraint "preset_rounds_name_length"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'invalid_format', 'number_owner', 'error:new row for relation "preset_rounds" violates check constraint "preset_rounds_format_check"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'invalid_bow_type', 'number_owner', 'error:new row for relation "preset_rounds" violates check constraint "preset_rounds_bow_type_check"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_name', 'number_owner', 'error:null value in column "name" of relation "preset_rounds" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_format', 'number_owner', 'error:null value in column "format" of relation "preset_rounds" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_bow_type', 'number_owner', 'error:null value in column "bow_type" of relation "preset_rounds" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_position_key', 'number_owner', 'error:null value in column "position_key" of relation "preset_distances" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_is_marked', 'number_owner', 'error:null value in column "is_marked" of relation "preset_distances" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'missing_target_face', 'number_owner', 'error:null value in column "target_face_id" of relation "preset_distances" violates not-null constraint', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'marked_without_distance', 'number_owner', 'error:new row for relation "preset_distances" violates check constraint "preset_distances_marked_requires_distance"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'total_ends_zero', 'number_owner', 'error:new row for relation "preset_distances" violates check constraint "preset_distances_total_ends_positive"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'distance_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'total_ends_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'arrows_per_end_over_limit', 'number_owner', 'error:[PT422]距離・総エンド数・矢数が上限を超えています。', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'invalid', 'unknown_target_face', 'number_owner', 'error:insert or update on table "preset_distances" violates foreign key constraint "preset_distances_target_face_id_fkey"', 'presets=0 owner=- format=- bow=- distance_rows=0 distances=[]'),
  ('save_round_as_preset', 'idempotent', 'duplicate_save', 'number_owner', 'ok', 'presets=2 owner=number_owner format=field bow=compound distance_rows=4 distances=[a:50:true:6x6:0001 b:-:false:4x6:0001]');

create temp table rpc_actual as
select e.rpc, e.aspect, e.variant, e.actor, r.result, r.state
from rpc_expected e
join rpc_call c using (rpc, aspect, variant)
cross join lateral pg_temp.rpc_run(e.actor, c.setup, c.call, c.repeat, c.probe, e.rpc in (
  'add_round_owner', 'leave_round', 'assign_round_shooter', 'unassign_round_shooter',
  'create_team', 'rename_team', 'delete_team', 'issue_team_invite_code', 'delete_team_invite_code', 'join_team',
  'remove_team_member', 'set_team_member_role'
) or (e.rpc, e.variant) in (
  ('create_round', 'missing_shooter_event_id'), ('create_round', 'used_shooter_event_id'), ('add_round_shooter', 'missing_event_id')
)) as r;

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
