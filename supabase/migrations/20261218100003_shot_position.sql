-- 着弾位置の記録(rounds/shot-position)。矢の行と矢の変更の履歴に着弾位置を足し、矢の記録と複製を合わせる。
-- 既存のRPCの引数と応答の形は残し、足す引数は任意にする(開いたままの古い版の画面が、新しいDBのRPCを呼ぶため)。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 着弾位置(cm)。的のスポットの中心(target_face_spots)と同じ座標で、的の中心が原点、右と上が正。NULLは着弾位置が無いこと。
ALTER TABLE public.shots
    ADD COLUMN x numeric(5,2),
    ADD COLUMN y numeric(5,2)
        CONSTRAINT shots_position_pair CHECK ((x IS NULL) = (y IS NULL));

-- 記録の行(RECORDED)は記録した着弾位置、取消の行(CLEARED)はNULL。値の規則は、ほかの履歴の項目と同じくRPCが保つ。
ALTER TABLE public.shot_events
    ADD COLUMN x numeric(5,2),
    ADD COLUMN y numeric(5,2);

-- 矢の記録。各要素の任意の`x`と`y`(着弾位置、cm)を足す。2つとも無いかNULLなら着弾位置の無い記録で、そのマスの着弾位置を消す。
-- 着弾位置と点数が合うか、着弾位置が的の中かは確かめない。小計入力の距離への記録は効かない(UNFIT)。
CREATE OR REPLACE FUNCTION public.record_shots(p_shots jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_shot jsonb;
  v_distance_id uuid;
  v_round_id uuid;
  v_round_disabled_at timestamptz;
  v_distance_disabled_at timestamptz;
  v_total_ends bigint;
  v_arrows_per_end bigint;
  v_target_face_id uuid;
  v_distance_mode text;
  v_end bigint;
  v_shot_number bigint;
  v_score_str text;
  v_score_int bigint;
  v_shooter_value jsonb;
  v_shooter_numeric numeric;
  v_shooter_number bigint;
  v_x numeric;
  v_y numeric;
  -- 記録の操作は、点数、射手の番号、着弾位置の全てを書く。
  v_applied constant text[] := array['score', 'shooter_number', 'position'];
  v_results jsonb := '[]'::jsonb;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 契約の検証。マス(end_number、shot_number)の無い要素は拒否する。
  if p_shots is null or jsonb_typeof(p_shots) <> 'array' or jsonb_array_length(p_shots) > 100 then
    raise exception 'shot_list_invalid' using errcode = 'PT422';
  end if;
  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    if jsonb_typeof(v_shot) <> 'object' then
      raise exception 'shot_list_invalid' using errcode = 'PT422';
    end if;
    if coalesce(jsonb_typeof(v_shot -> 'distance_id'), '') <> 'string'
      or coalesce((v_shot ->> 'distance_id') !~ v_uuid_re, true) then
      raise exception 'shot_distance_id_invalid' using errcode = 'PT422';
    end if;
    if coalesce(jsonb_typeof(v_shot -> 'shot_event_id'), '') <> 'string'
      or coalesce((v_shot ->> 'shot_event_id') !~ v_uuid_re, true) then
      raise exception 'shot_event_id_invalid' using errcode = 'PT422';
    end if;
    if coalesce(jsonb_typeof(v_shot -> 'end_number'), '') <> 'number'
      or coalesce(jsonb_typeof(v_shot -> 'shot_number'), '') <> 'number'
      or coalesce((v_shot #>> '{end_number}') !~ '^[1-9][0-9]{0,15}$', true)
      or coalesce((v_shot #>> '{shot_number}') !~ '^[1-9][0-9]{0,15}$', true) then
      raise exception 'shot_cell_invalid' using errcode = 'PT422';
    end if;
    if coalesce(jsonb_typeof(v_shot -> 'score_str'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'score_int'), '') <> 'number'
      or coalesce((v_shot #>> '{score_int}') !~ '^-?[0-9]{1,15}$', true)
      or (v_shot ->> 'score_str') = '' then
      raise exception 'shot_score_invalid' using errcode = 'PT422';
    end if;
    -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをbigintにする。
    v_shooter_value := v_shot -> 'shooter_number';
    if v_shooter_value is null or jsonb_typeof(v_shooter_value) <> 'number' then
      raise exception 'shot_shooter_number_invalid' using errcode = 'PT422';
    end if;
    v_shooter_numeric := (v_shooter_value #>> '{}')::numeric;
    if v_shooter_numeric < 1 or v_shooter_numeric > 4 or v_shooter_numeric <> trunc(v_shooter_numeric) then
      raise exception 'shot_shooter_number_invalid' using errcode = 'PT422';
    end if;
    -- 着弾位置は、2つとも無いかNULLか、2つとも数である。数は小数2桁に丸めた後の絶対値が1000未満(列の型の範囲。超えるとDBの失敗になり、送り直しで同期が止まる)。
    if coalesce(jsonb_typeof(v_shot -> 'x'), 'null') = 'null' and coalesce(jsonb_typeof(v_shot -> 'y'), 'null') = 'null' then
      continue;
    end if;
    if coalesce(jsonb_typeof(v_shot -> 'x'), '') <> 'number' or coalesce(jsonb_typeof(v_shot -> 'y'), '') <> 'number'
      or abs(round((v_shot #>> '{x}')::numeric, 2)) >= 1000
      or abs(round((v_shot #>> '{y}')::numeric, 2)) >= 1000 then
      raise exception 'shot_position_invalid' using errcode = 'PT422';
    end if;
  end loop;

  perform 1 from users where id = auth.uid() for key share;

  perform 1 from rounds r
  where r.id in (
    select d.round_id
    from jsonb_array_elements(p_shots) as shot
    join distances d on d.id = (shot ->> 'distance_id')::uuid
  )
  order by r.id
  for share;

  -- バッチ内のdistanceをID順にロックする。
  -- 履歴への追記はこのロックの後に行う(同じマスの履歴のseqを確定の順に並べるため)。
  -- 存在しない距離は、要素ごとにMISSINGとして返す。
  for v_distance_id in
    select distinct (shot ->> 'distance_id')::uuid
    from jsonb_array_elements(p_shots) as shot
    order by 1
  loop
    v_round_id := null;
    select d.round_id into v_round_id
    from distances d
    where d.id = v_distance_id
    for update;

    if v_round_id is not null and not is_round_editor(v_round_id) then
      raise exception 'record_shots_forbidden' using errcode = 'PT403';
    end if;
  end loop;

  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    v_distance_id := (v_shot ->> 'distance_id')::uuid;
    v_end := (v_shot ->> 'end_number')::bigint;
    v_shot_number := (v_shot ->> 'shot_number')::bigint;
    v_score_str := v_shot ->> 'score_str';
    v_score_int := (v_shot ->> 'score_int')::bigint;
    v_shooter_number := (v_shot ->> 'shooter_number')::numeric::bigint;
    v_x := round((v_shot ->> 'x')::numeric, 2);
    v_y := round((v_shot ->> 'y')::numeric, 2);

    select d.round_id, d.disabled_at, d.total_ends, d.arrows_per_end, d.target_face_id, d.mode, r.disabled_at
      into v_round_id, v_distance_disabled_at, v_total_ends, v_arrows_per_end, v_target_face_id, v_distance_mode, v_round_disabled_at
    from distances d
    join rounds r on r.id = d.round_id
    where d.id = v_distance_id;

    if not found then
      v_results := v_results || jsonb_build_object(
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'MISSING'
      );
      continue;
    end if;

    -- 効いた操作の再送は、効いた結果を返し、書かない(後で消した矢を生き返らせない)。
    perform 1 from shot_events where event_id = (v_shot ->> 'shot_event_id')::uuid;
    if found then
      v_results := v_results || jsonb_build_object(
        'applied', true, 'applied_fields', to_jsonb(v_applied),
        'rejected_fields', '[]'::jsonb, 'reason', null::text
      );
      continue;
    end if;

    if v_round_disabled_at is not null or v_distance_disabled_at is not null then
      v_results := v_results || jsonb_build_object(
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'DISABLED'
      );
      continue;
    end if;

    -- 小計入力の距離は矢を持たない。現在の構成に収まらないマス・点数も効かせない。射数/エンドの上限は、この範囲の判定と主キーで守る。
    if v_distance_mode = 'total'
      or not shot_fits(v_target_face_id, v_total_ends, v_arrows_per_end, v_end, v_shot_number, v_score_str, v_score_int) then
      v_results := v_results || jsonb_build_object(
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'UNFIT'
      );
      continue;
    end if;

    insert into shot_events (
      event_id, round_id, distance_id, end_number, shot_number, type, author_id,
      shooter_number, score_str, score_int, x, y, set_fields
    )
    values (
      (v_shot ->> 'shot_event_id')::uuid, v_round_id, v_distance_id, v_end, v_shot_number, 'RECORDED', auth.uid(),
      v_shooter_number, v_score_str, v_score_int, v_x, v_y, v_applied
    );

    insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y)
    values (v_round_id, v_distance_id, v_end, v_shot_number, v_shooter_number, v_score_str, v_score_int, v_x, v_y)
    on conflict (distance_id, end_number, shot_number) do update
    set score_str = excluded.score_str, score_int = excluded.score_int, shooter_number = excluded.shooter_number,
      x = excluded.x, y = excluded.y;

    v_results := v_results || jsonb_build_object(
      'applied', true, 'applied_fields', to_jsonb(v_applied),
      'rejected_fields', '[]'::jsonb, 'reason', null::text
    );
  end loop;

  return v_results;
end;
$_$;

-- ラウンドの分離。ラウンドの種類と射数、距離の入力方式と小計、矢の着弾位置も写す。小計は、距離の作成の後の更新として記録する。
CREATE OR REPLACE FUNCTION public.split_round(p_round_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_round public.rounds;
  v_new_round_id uuid := gen_random_uuid();
  v_shooter_number bigint;
begin
  perform 1 from public.users where id = auth.uid() for key share;

  select * into v_round from public.rounds where id = p_round_id for update;

  if not public.is_round_editor(p_round_id) then
    raise exception 'split_round_forbidden' using errcode = 'PT403';
  end if;

  insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type, mode, arrow_count)
  values (gen_random_uuid(), v_new_round_id, 'CREATED', auth.uid(), v_round.name, v_round.date, v_round.format, v_round.bow_type, v_round.mode, v_round.arrow_count);
  if v_round.status = 'completed' then
    insert into public.round_events (event_id, round_id, type, author_id, set_fields, status)
    values (gen_random_uuid(), v_new_round_id, 'UPDATED', auth.uid(), array['status'], v_round.status);
  end if;

  insert into public.rounds (id, name, date, format, bow_type, status, mode, arrow_count, created_at)
  values (v_new_round_id, v_round.name, v_round.date, v_round.format, v_round.bow_type, v_round.status, v_round.mode, v_round.arrow_count, v_round.created_at);

  select shooter_number into v_shooter_number
  from public.round_owners where round_id = p_round_id and user_id = auth.uid();
  insert into public.round_owners (round_id, user_id, shooter_number)
  values (v_new_round_id, auth.uid(), v_shooter_number);
  insert into public.round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (v_new_round_id, auth.uid(), auth.uid(), 'ADDED', v_shooter_number);

  -- 距離の並び順の値は、今の表示順で振り直す(a、b、…、z、za)。同じ値の距離はIDの順に並ぶため、IDを振り直すと順が変わりうる。
  with source as materialized (
    select
      d.id as old_id,
      gen_random_uuid() as new_id,
      row_number() over (order by d.position_key, d.id) as n,
      d.distance, d.is_marked, d.total_ends, d.arrows_per_end, d.target_face_id, d.mode, d.total
    from public.distances d
    where d.round_id = p_round_id and d.disabled_at is null
  ),
  copies as materialized (
    select
      s.*,
      repeat('z', ((s.n - 1) / 26)::integer) || chr(97 + ((s.n - 1) % 26)::integer) as position_key
    from source s
  ),
  new_distances as (
    insert into public.distances (id, round_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode, total)
    select c.new_id, v_new_round_id, c.position_key, c.distance, c.is_marked, c.total_ends, c.arrows_per_end, c.target_face_id, c.mode, c.total
    from copies c
  ),
  new_distance_events as (
    insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode)
    select gen_random_uuid(), v_new_round_id, c.new_id, 'CREATED', auth.uid(), c.position_key, c.distance, c.is_marked, c.total_ends, c.arrows_per_end, c.target_face_id, c.mode
    from copies c
    order by c.n
  ),
  new_total_events as (
    insert into public.distance_events (event_id, round_id, distance_id, type, author_id, set_fields, position_key, total)
    select gen_random_uuid(), v_new_round_id, c.new_id, 'UPDATED', auth.uid(), array['total'], c.position_key, c.total
    from copies c
    where c.total is not null
    order by c.n
  ),
  new_shots as (
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y)
    select v_new_round_id, c.new_id, s.end_number, s.shot_number, s.shooter_number, s.score_str, s.score_int, s.x, s.y
    from copies c
    join public.shots s on s.distance_id = c.old_id
    returning distance_id, end_number, shot_number, shooter_number, score_str, score_int, x, y
  )
  insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number, score_str, score_int, x, y, set_fields)
  select gen_random_uuid(), v_new_round_id, s.distance_id, s.end_number, s.shot_number, 'RECORDED', auth.uid(), s.shooter_number, s.score_str, s.score_int, s.x, s.y, array['score', 'shooter_number', 'position']
  from new_shots s;

  perform public.leave_round(p_round_id);
  return v_new_round_id;
end;
$$;

commit;
