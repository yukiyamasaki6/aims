-- 小計入力の距離と近射(rounds/aggregate-input)。ラウンドの種類と射数、距離の入力方式と小計を足し、書き込みのRPC、複製、点数一覧と出力の関数を合わせる。
-- 既存のRPCの引数と応答の形は残し、足す引数には既定値を持たせる(開いたままの古い版の画面が、新しいDBのRPCを呼ぶため)。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- ラウンドの種類(target: 距離を持つ通常のラウンド、blank_bale: 近射)と、近射の射数。射数は近射のときだけ値を持つ。
ALTER TABLE public.rounds
    ADD COLUMN mode text DEFAULT 'target'::text NOT NULL
        CONSTRAINT rounds_mode_check CHECK (mode IN ('target', 'blank_bale')),
    ADD COLUMN arrow_count bigint
        CONSTRAINT rounds_arrow_count_range CHECK ((arrow_count >= 0) AND (arrow_count <= 720))
        CONSTRAINT rounds_arrow_count_mode CHECK ((mode = 'blank_bale') = (arrow_count IS NOT NULL));

-- 距離の入力方式(shots: 矢ごと、total: 小計)と、入力した小計。小計は小計入力の距離だけが持ち、NULLは未入力。
-- 小計の上限(総エンド数×射数/エンド×的の最高点)は的によるため、RPCが判定する。
ALTER TABLE public.distances
    ADD COLUMN mode text DEFAULT 'shots'::text NOT NULL
        CONSTRAINT distances_mode_check CHECK (mode IN ('shots', 'total')),
    ADD COLUMN total bigint
        CONSTRAINT distances_total_positive CHECK (total >= 0)
        CONSTRAINT distances_total_mode CHECK ((mode = 'total') OR (total IS NULL));

-- 変更の履歴。作成の行は種類(ラウンドは射数も)を持ち、更新の行は射数・入力方式・小計を`set_fields`の項目として持つ。
ALTER TABLE public.round_events
    ADD COLUMN mode text
        CONSTRAINT round_events_mode_check CHECK (mode IS NULL OR mode IN ('target', 'blank_bale')),
    ADD COLUMN arrow_count bigint;

ALTER TABLE public.distance_events
    ADD COLUMN mode text
        CONSTRAINT distance_events_mode_check CHECK (mode IS NULL OR mode IN ('shots', 'total')),
    ADD COLUMN total bigint;

-- 距離の小計。小計(NULLは0)と有効な矢の点数の和の和である。小計入力の距離は矢を持たず、素点入力の距離は小計を持たないので、どちらかの項は0になる。
-- 点数一覧と出力の関数(SECURITY DEFINER)だけが呼ぶ。インライン化されるよう、SET search_pathを付けず、名前はスキーマで修飾する。
CREATE FUNCTION public.distance_subtotal(p_distance_id uuid, p_total bigint) RETURNS bigint
    LANGUAGE sql STABLE
    AS $$
  select coalesce(p_total, 0) + coalesce((select sum(s.score_int) from public.shots s where s.distance_id = p_distance_id), 0)::bigint
$$;

REVOKE EXECUTE ON FUNCTION public.distance_subtotal(p_distance_id uuid, p_total bigint) FROM PUBLIC;

-- 小計の上限(総エンド数×射数/エンド×的の最高点)。呼ぶのはSECURITY DEFINERのRPCの中だけである。
CREATE FUNCTION public.distance_total_limit(p_target_face_id uuid, p_total_ends bigint, p_arrows_per_end bigint) RETURNS bigint
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select p_total_ends * p_arrows_per_end * coalesce((
    select max(r.score_int)
    from target_face_spots sp
    join target_face_rings r on r.spot_id = sp.id
    where sp.target_face_id = p_target_face_id
  ), 0)
$$;

REVOKE EXECUTE ON FUNCTION public.distance_total_limit(p_target_face_id uuid, p_total_ends bigint, p_arrows_per_end bigint) FROM PUBLIC;

-- 作成。種類(p_mode)と、距離ごとの入力方式(`mode`、無ければshots)を足す。近射は距離を持たない。
DROP FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb);

CREATE FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb, p_mode text DEFAULT 'target'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_distance jsonb;
  v_event_type text;
  v_event_author uuid;
  v_target_face_id uuid;
  v_is_marked boolean;
  v_distance_value numeric;
  v_arrow_count bigint;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 重複の判定（契約の検証より先。確定済みの作成の再送が、後から厳しくした検証で拒否されないため）
  select type, author_id into v_event_type, v_event_author
  from round_events where event_id = p_round_event_id;
  if found then
    if v_event_author <> auth.uid() then
      raise exception 'create_round_forbidden' using errcode = 'PT403';
    end if;
    if v_event_type <> 'CREATED' then
      raise exception 'round_event_id_invalid' using errcode = 'PT422';
    end if;
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 契約の検証。拒否の文言は、項目ごとに作成と更新で共有する。
  if p_id is null then
    raise exception 'round_id_invalid' using errcode = 'PT422';
  end if;
  if p_name is null or char_length(p_name) > 50 then
    raise exception 'round_name_invalid' using errcode = 'PT422';
  end if;
  if p_date is null then
    raise exception 'round_date_invalid' using errcode = 'PT422';
  end if;
  if p_format is null or p_format not in ('outdoor', 'indoor', 'field') then
    raise exception 'round_format_invalid' using errcode = 'PT422';
  end if;
  if p_bow_type is null or p_bow_type not in ('recurve', 'compound', 'barebow') then
    raise exception 'round_bow_type_invalid' using errcode = 'PT422';
  end if;
  if p_mode is null or p_mode not in ('target', 'blank_bale') then
    raise exception 'round_mode_invalid' using errcode = 'PT422';
  end if;
  if p_distances is null or jsonb_typeof(p_distances) <> 'array' then
    raise exception 'round_distances_invalid' using errcode = 'PT422';
  end if;
  -- 近射は距離を持たない。
  if p_mode = 'blank_bale' and jsonb_array_length(p_distances) > 0 then
    raise exception 'round_distances_invalid' using errcode = 'PT422';
  end if;

  for v_distance in select * from jsonb_array_elements(p_distances)
  loop
    if jsonb_typeof(v_distance) <> 'object' then
      raise exception 'round_distances_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_distance -> 'distance_event_id') is distinct from 'string'
      or (v_distance ->> 'distance_event_id') !~ v_uuid_re then
      raise exception 'distance_event_id_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_distance -> 'id') is distinct from 'string'
      or (v_distance ->> 'id') !~ v_uuid_re then
      raise exception 'distance_id_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_distance -> 'position_key') is distinct from 'string'
      or (v_distance ->> 'position_key') = '' then
      raise exception 'distance_position_key_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_distance -> 'is_marked') is distinct from 'boolean' then
      raise exception 'distance_is_marked_invalid' using errcode = 'PT422';
    end if;
    -- 入力方式は、無ければ素点入力とする(入力方式を送らない古い版の作成)。
    if v_distance ? 'mode' and (
      jsonb_typeof(v_distance -> 'mode') is distinct from 'string'
      or (v_distance ->> 'mode') not in ('shots', 'total')
    ) then
      raise exception 'distance_mode_invalid' using errcode = 'PT422';
    end if;
    -- 距離の長さ(distance)と構成(total_ends、arrows_per_end、target_face_id)は、更新のdistance、configと同じ項目として扱う。
    v_is_marked := (v_distance ->> 'is_marked')::boolean;
    if jsonb_typeof(v_distance -> 'distance') not in ('number', 'null') then
      raise exception 'distance_length_invalid' using errcode = 'PT422';
    end if;
    v_distance_value := (v_distance ->> 'distance')::numeric;
    if (v_distance_value is not null and (
        v_distance_value < 1 or v_distance_value <> trunc(v_distance_value)
      ))
      or distance_config_over_limit(v_distance_value, null, null)
      or (v_is_marked and v_distance_value is null) then
      raise exception 'distance_length_invalid' using errcode = 'PT422';
    end if;
    if p_format <> 'field' and not v_is_marked then
      raise exception 'distance_is_marked_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(v_distance -> 'total_ends') is distinct from 'number'
      or jsonb_typeof(v_distance -> 'arrows_per_end') is distinct from 'number'
      or jsonb_typeof(v_distance -> 'target_face_id') is distinct from 'string'
      or (v_distance ->> 'target_face_id') !~ v_uuid_re then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
    v_target_face_id := (v_distance ->> 'target_face_id')::uuid;
    if (v_distance ->> 'total_ends')::numeric < 1
      or (v_distance ->> 'total_ends')::numeric <> trunc((v_distance ->> 'total_ends')::numeric)
      or (v_distance ->> 'arrows_per_end')::numeric < 1
      or (v_distance ->> 'arrows_per_end')::numeric <> trunc((v_distance ->> 'arrows_per_end')::numeric)
      or distance_config_over_limit(
        null, (v_distance ->> 'total_ends')::numeric, (v_distance ->> 'arrows_per_end')::numeric
      )
      or not exists (select 1 from target_faces where id = v_target_face_id) then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
  end loop;

  -- 近射の射数は0で始まる。
  v_arrow_count := case when p_mode = 'blank_bale' then 0 end;

  -- 記録。新しいラウンドと距離の行はロックしない。作成が確定するまで対象の行が無く、その対象へのほかの書き込みは走らない。
  -- IDは端末が作成のたびに新しく作る。別の作成とIDが重なる要求は、一意の制約の違反で失敗する。
  insert into round_events (event_id, round_id, type, author_id, name, date, format, bow_type, mode, arrow_count)
  values (p_round_event_id, p_id, 'CREATED', auth.uid(), p_name, p_date, p_format, p_bow_type, p_mode, v_arrow_count)
  on conflict (event_id) do nothing;

  -- 同じ作成の要求は並行しうる。先の要求が未確定なら上の追加は確定を待ち、確定した場合は追加せず、記録した結果を返す。
  if not found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  insert into rounds (id, name, date, format, bow_type, mode, arrow_count)
  values (p_id, p_name, p_date, p_format, p_bow_type, p_mode, v_arrow_count);

  insert into round_owners (round_id, user_id, shooter_number)
  values (p_id, auth.uid(), 1);

  insert into round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (p_id, auth.uid(), auth.uid(), 'ADDED', 1);

  for v_distance in select * from jsonb_array_elements(p_distances)
  loop
    insert into distance_events (
      event_id, round_id, distance_id, type, author_id,
      position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode
    )
    values (
      (v_distance ->> 'distance_event_id')::uuid, p_id, (v_distance ->> 'id')::uuid, 'CREATED', auth.uid(),
      v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint, (v_distance ->> 'is_marked')::boolean,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint, (v_distance ->> 'target_face_id')::uuid,
      coalesce(v_distance ->> 'mode', 'shots')
    );

    insert into distances (
      id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, mode
    )
    values (
      (v_distance ->> 'id')::uuid, p_id, v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint,
      (v_distance ->> 'target_face_id')::uuid, (v_distance ->> 'is_marked')::boolean,
      coalesce(v_distance ->> 'mode', 'shots')
    );
  end loop;

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb, p_mode text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb, p_mode text) TO authenticated;

-- 距離の追加。入力方式(p_mode)を足す。近射のラウンドへの追加は効かない。
DROP FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean);

CREATE FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean, p_mode text DEFAULT 'shots'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_format text;
  v_round_mode text;
  v_round_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- update_roundと競合する親行のロックを取ってからformatを読む。
  -- 新しい距離の行はロックしない。作成が確定するまで距離の行が無く、その距離へのほかの書き込みは走らない。
  select format, mode, disabled_at into v_format, v_round_mode, v_round_disabled_at
  from rounds
  where id = p_round_id
  for share;

  if v_format is null or not is_round_editor(p_round_id) then
    raise exception 'create_distance_forbidden' using errcode = 'PT403';
  end if;

  perform 1 from distance_events where event_id = p_distance_event_id;
  if found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 契約の検証。拒否の文言は、create_roundの距離と共有する。
  if p_id is null then
    raise exception 'distance_id_invalid' using errcode = 'PT422';
  end if;
  if p_position_key is null or p_position_key = '' then
    raise exception 'distance_position_key_invalid' using errcode = 'PT422';
  end if;
  if p_is_marked is null then
    raise exception 'distance_is_marked_invalid' using errcode = 'PT422';
  end if;
  if (p_distance is not null and p_distance < 1)
    or distance_config_over_limit(p_distance, null, null)
    or (p_is_marked and p_distance is null) then
    raise exception 'distance_length_invalid' using errcode = 'PT422';
  end if;
  if p_total_ends is null or p_total_ends < 1
    or p_arrows_per_end is null or p_arrows_per_end < 1
    or distance_config_over_limit(null, p_total_ends, p_arrows_per_end)
    or not exists (select 1 from target_faces where id = p_target_face_id) then
    raise exception 'distance_config_invalid' using errcode = 'PT422';
  end if;
  if p_mode is null or p_mode not in ('shots', 'total') then
    raise exception 'distance_mode_invalid' using errcode = 'PT422';
  end if;

  -- 規則の判定
  if v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;
  if not p_is_marked and v_format <> 'field' then
    return jsonb_build_object('applied', false, 'reason', 'INVARIANT');
  end if;
  -- 近射は距離を持たない。
  if v_round_mode = 'blank_bale' then
    return jsonb_build_object('applied', false, 'reason', 'INVARIANT');
  end if;

  insert into distance_events (
    event_id, round_id, distance_id, type, author_id,
    position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode
  )
  values (
    p_distance_event_id, p_round_id, p_id, 'CREATED', auth.uid(),
    p_position_key, p_distance, p_is_marked, p_total_ends, p_arrows_per_end, p_target_face_id, p_mode
  )
  on conflict (event_id) do nothing;

  -- 親のロックはFOR SHAREで、同じ操作の要求は並行しうる。先の要求が未確定なら上の追加は確定を待ち、確定した場合は追加せず、記録した結果を返す。
  -- 別の距離とIDが重なる要求は、一意の制約の違反で失敗する。
  if not found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  insert into distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, mode)
  values (p_id, p_round_id, p_position_key, p_distance, p_total_ends, p_arrows_per_end, p_target_face_id, p_is_marked, p_mode);

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean, p_mode text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean, p_mode text) TO authenticated;

-- ラウンドの更新。変更の項目に近射の射数(arrow_count)を足す。近射でないラウンドへの射数は効かない。
CREATE OR REPLACE FUNCTION public.update_round(p_round_event_id uuid, p_round_id uuid, p_changes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_disabled_at timestamptz;
  v_format text;
  v_mode text;
  v_set_fields text[];
  v_keys text[];
  v_applied text[] := '{}';
  v_rejected jsonb := '[]'::jsonb;
  v_name text;
  v_date date;
  v_new_format text;
  v_bow_type text;
  v_status text;
  v_arrow_count bigint;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- 距離の追加・更新も同じ親行を先にロックする。formatとis_markedの組合せの判定を
  -- 同じ直列化境界に置き、別の編集者がUnmarked距離を追加・変更できないようにする。
  -- 履歴への追記はこのロックの後に行う(同じラウンドの履歴のseqを確定の順に並べるため)。
  select disabled_at, format, mode into v_disabled_at, v_format, v_mode
  from rounds
  where id = p_round_id
  for update;

  if not found or not is_round_editor(p_round_id) then
    raise exception 'update_round_forbidden' using errcode = 'PT403';
  end if;

  select set_fields into v_set_fields
  from round_events where event_id = p_round_event_id;
  if found then
    v_applied := v_set_fields;
    if jsonb_typeof(p_changes) = 'object' then
      select coalesce(array_agg(k), '{}') into v_keys from jsonb_object_keys(p_changes) k;
    else
      v_keys := '{}';
    end if;
    return jsonb_build_object(
      'applied', true,
      'applied_fields', to_jsonb(v_applied),
      'rejected_fields', (
        select coalesce(jsonb_agg(jsonb_build_object('field', k, 'reason', 'REJECTED')), '[]'::jsonb)
        from unnest(v_keys) k
        where k <> all (v_applied)
      ),
      'reason', null::text
    );
  end if;

  -- 契約の検証
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'round_changes_invalid' using errcode = 'PT422';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_changes) k
    where k not in ('name', 'date', 'format', 'bow_type', 'status', 'arrow_count')
  ) then
    raise exception 'round_changes_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'name' and (
    jsonb_typeof(p_changes -> 'name') <> 'string' or char_length(p_changes ->> 'name') > 50
  ) then
    raise exception 'round_name_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'date' then
    if jsonb_typeof(p_changes -> 'date') <> 'string' or (p_changes ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'round_date_invalid' using errcode = 'PT422';
    end if;
    begin
      v_date := (p_changes ->> 'date')::date;
    exception when others then
      raise exception 'round_date_invalid' using errcode = 'PT422';
    end;
  end if;
  if p_changes ? 'format' and (
    jsonb_typeof(p_changes -> 'format') <> 'string'
    or (p_changes ->> 'format') not in ('outdoor', 'indoor', 'field')
  ) then
    raise exception 'round_format_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'bow_type' and (
    jsonb_typeof(p_changes -> 'bow_type') <> 'string'
    or (p_changes ->> 'bow_type') not in ('recurve', 'compound', 'barebow')
  ) then
    raise exception 'round_bow_type_invalid' using errcode = 'PT422';
  end if;

  if p_changes ? 'status' and (
    jsonb_typeof(p_changes -> 'status') <> 'string'
    or (p_changes ->> 'status') not in ('in_progress', 'completed')
  ) then
    raise exception 'round_status_invalid' using errcode = 'PT422';
  end if;
  -- 射数は0以上720以下の整数。
  if p_changes ? 'arrow_count' and (
    jsonb_typeof(p_changes -> 'arrow_count') <> 'number'
    or (p_changes #>> '{arrow_count}') !~ '^[0-9]{1,15}$'
    or (p_changes #>> '{arrow_count}')::numeric > 720
  ) then
    raise exception 'round_arrow_count_invalid' using errcode = 'PT422';
  end if;

  -- 規則の判定: 削除済みのラウンドは全項目が効かない。
  if v_disabled_at is not null then
    return jsonb_build_object(
      'applied', false, 'applied_fields', null::text[],
      'rejected_fields', '[]'::jsonb, 'reason', 'DISABLED'
    );
  end if;

  v_name := p_changes ->> 'name';
  v_new_format := p_changes ->> 'format';
  v_bow_type := p_changes ->> 'bow_type';
  v_status := p_changes ->> 'status';
  v_arrow_count := (p_changes #>> '{arrow_count}')::bigint;

  if p_changes ? 'name' then
    v_applied := array_append(v_applied, 'name');
  end if;
  if p_changes ? 'date' then
    v_applied := array_append(v_applied, 'date');
  end if;
  if p_changes ? 'format' then
    if v_new_format <> 'field' and exists (
      select 1 from distances
      where round_id = p_round_id and is_marked = false and disabled_at is null
    ) then
      v_rejected := v_rejected || jsonb_build_object('field', 'format', 'reason', 'INVARIANT');
    else
      v_applied := array_append(v_applied, 'format');
    end if;
  end if;
  if p_changes ? 'bow_type' then
    v_applied := array_append(v_applied, 'bow_type');
  end if;
  if p_changes ? 'status' then
    v_applied := array_append(v_applied, 'status');
  end if;
  -- 射数は近射だけが持つ。
  if p_changes ? 'arrow_count' then
    if v_mode <> 'blank_bale' then
      v_rejected := v_rejected || jsonb_build_object('field', 'arrow_count', 'reason', 'INVARIANT');
    else
      v_applied := array_append(v_applied, 'arrow_count');
    end if;
  end if;

  if cardinality(v_applied) = 0 then
    return jsonb_build_object(
      'applied', false, 'applied_fields', '[]'::jsonb,
      'rejected_fields', v_rejected, 'reason', null::text
    );
  end if;

  insert into round_events (event_id, round_id, type, author_id, set_fields, name, date, format, bow_type, status, arrow_count)
  values (
    p_round_event_id, p_round_id, 'UPDATED', auth.uid(), v_applied,
    case when 'name' = any (v_applied) then v_name end,
    case when 'date' = any (v_applied) then v_date end,
    case when 'format' = any (v_applied) then v_new_format end,
    case when 'bow_type' = any (v_applied) then v_bow_type end,
    case when 'status' = any (v_applied) then v_status end,
    case when 'arrow_count' = any (v_applied) then v_arrow_count end
  );

  update rounds
  set
    name = case when 'name' = any (v_applied) then v_name else name end,
    date = case when 'date' = any (v_applied) then v_date else date end,
    format = case when 'format' = any (v_applied) then v_new_format else format end,
    bow_type = case when 'bow_type' = any (v_applied) then v_bow_type else bow_type end,
    status = case when 'status' = any (v_applied) then v_status else status end,
    arrow_count = case when 'arrow_count' = any (v_applied) then v_arrow_count else arrow_count end
  where id = p_round_id;

  return jsonb_build_object(
    'applied', true, 'applied_fields', to_jsonb(v_applied),
    'rejected_fields', v_rejected, 'reason', null::text
  );
end;
$_$;

-- 距離の更新。変更の項目に入力方式(mode)と小計(total)を足す。項目は、入力方式、構成、小計の順に、それまでに効いた値で判定する。
-- 入力方式は常に効く。今と同じ値なら何も変えず、履歴にも書かない(効いた項目としては返す)。素点入力から小計入力へは、有効な矢の点数の和を小計にし(矢が無ければNULL)、矢を全て消して矢ごとに取消の履歴を書く。小計入力から素点入力へは、小計をNULLにする。
-- 構成は、有効な矢が新しい構成に収まり、小計が未入力か新しい構成の上限以下のときだけ効く。小計は、入力方式が小計入力で、値が構成の上限以下のときだけ効く。
CREATE OR REPLACE FUNCTION public.update_distance(p_distance_event_id uuid, p_distance_id uuid, p_changes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_round_id uuid;
  v_format text;
  v_round_disabled_at timestamptz;
  v_distance_disabled_at timestamptz;
  v_distance bigint;
  v_is_marked boolean;
  v_total_ends bigint;
  v_arrows_per_end bigint;
  v_target_face_id uuid;
  v_mode text;
  v_total bigint;
  v_set_fields text[];
  v_keys text[];
  v_applied text[] := '{}';
  v_rejected jsonb := '[]'::jsonb;
  v_new_distance bigint;
  v_new_is_marked boolean;
  v_new_total_ends bigint;
  v_new_arrows_per_end bigint;
  v_new_target_face_id uuid;
  v_new_mode text;
  v_new_total bigint;
  v_mode_switched boolean := false;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  perform 1 from users where id = auth.uid() for key share;

  select round_id into v_round_id
  from distances
  where id = p_distance_id;

  -- 対象が存在しない（効かなかった距離の追加の後続）操作は、拒否せず、効かないと返す。
  -- 距離IDは端末が作る推測できないUUIDで、存在しないことだけを返すため、他のラウンドの情報は漏れない。
  if v_round_id is null then
    return jsonb_build_object(
      'applied', false, 'applied_fields', null::text[],
      'rejected_fields', '[]'::jsonb, 'reason', 'MISSING'
    );
  end if;

  -- formatとis_markedの組合せを変える全RPCは親rounds行を先にロックする。
  select format, disabled_at into v_format, v_round_disabled_at
  from rounds
  where id = v_round_id
  for share;

  -- 得点の記録・取消も同じdistance行をロックするため、構成の変更と矢の記録を直列化する。
  -- 履歴への追記はこのロックの後に行う(同じ距離の履歴のseqを確定の順に並べるため)。
  select disabled_at, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode, total
    into v_distance_disabled_at, v_distance, v_is_marked, v_total_ends, v_arrows_per_end, v_target_face_id, v_mode, v_total
  from distances
  where id = p_distance_id
  for update;

  if not is_round_editor(v_round_id) then
    raise exception 'update_distance_forbidden' using errcode = 'PT403';
  end if;

  select set_fields into v_set_fields
  from distance_events where event_id = p_distance_event_id;
  if found then
    if jsonb_typeof(p_changes) = 'object' then
      select coalesce(array_agg(k), '{}') into v_keys from jsonb_object_keys(p_changes) k;
    else
      v_keys := '{}';
    end if;
    -- 記録した項目を、差分のキー（構成の3項目はconfig）へ戻して返す。入力方式の切り替えが書いた小計は、送った項目に小計が無ければ返さない。
    -- 入力方式は常に効く(今と同じ値なら履歴に書かない)ので、送った項目にあれば返す。
    v_applied := array(
      select k from unnest(array['distance', 'is_marked', 'config', 'mode', 'total']) k
      where (k = any (v_set_fields) or (k = 'config' and v_set_fields && array['total_ends', 'arrows_per_end', 'target_face_id'])
          or k = 'mode')
        and (k not in ('total', 'mode') or k = any (v_keys))
    );
    return jsonb_build_object(
      'applied', true,
      'applied_fields', to_jsonb(v_applied),
      'rejected_fields', (
        select coalesce(jsonb_agg(jsonb_build_object('field', k, 'reason', 'REJECTED')), '[]'::jsonb)
        from unnest(v_keys) k
        where k <> all (v_applied)
      ),
      'reason', null::text
    );
  end if;

  -- 契約の検証
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'distance_changes_invalid' using errcode = 'PT422';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_changes) k
    where k not in ('distance', 'is_marked', 'config', 'mode', 'total')
  ) then
    raise exception 'distance_changes_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'distance' and jsonb_typeof(p_changes -> 'distance') <> 'null' and (
    jsonb_typeof(p_changes -> 'distance') <> 'number' or (p_changes #>> '{distance}') !~ '^[1-9][0-9]{0,15}$'
  ) then
    raise exception 'distance_length_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'distance' and distance_config_over_limit((p_changes #>> '{distance}')::numeric, null, null) then
    raise exception 'distance_length_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'is_marked' and jsonb_typeof(p_changes -> 'is_marked') <> 'boolean' then
    raise exception 'distance_is_marked_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'config' then
    if jsonb_typeof(p_changes -> 'config') <> 'object'
      or (select count(*) from jsonb_object_keys(p_changes -> 'config')) <> 3
      or not ((p_changes -> 'config') ?& array['total_ends', 'arrows_per_end', 'target_face_id']) then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
    if jsonb_typeof(p_changes -> 'config' -> 'total_ends') <> 'number'
      or (p_changes #>> '{config,total_ends}') !~ '^[1-9][0-9]{0,15}$'
      or jsonb_typeof(p_changes -> 'config' -> 'arrows_per_end') <> 'number'
      or (p_changes #>> '{config,arrows_per_end}') !~ '^[1-9][0-9]{0,15}$'
      or jsonb_typeof(p_changes -> 'config' -> 'target_face_id') <> 'string'
      or (p_changes #>> '{config,target_face_id}') !~ v_uuid_re then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
    if distance_config_over_limit(
      null, (p_changes #>> '{config,total_ends}')::numeric, (p_changes #>> '{config,arrows_per_end}')::numeric
    ) then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
    v_new_total_ends := (p_changes #>> '{config,total_ends}')::bigint;
    v_new_arrows_per_end := (p_changes #>> '{config,arrows_per_end}')::bigint;
    v_new_target_face_id := (p_changes #>> '{config,target_face_id}')::uuid;
    if not exists (select 1 from target_faces where id = v_new_target_face_id) then
      raise exception 'distance_config_invalid' using errcode = 'PT422';
    end if;
  end if;
  if (p_changes -> 'is_marked') = 'true'::jsonb and (p_changes -> 'distance') = 'null'::jsonb then
    raise exception 'distance_length_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'mode' and (
    jsonb_typeof(p_changes -> 'mode') <> 'string'
    or (p_changes ->> 'mode') not in ('shots', 'total')
  ) then
    raise exception 'distance_mode_invalid' using errcode = 'PT422';
  end if;
  -- 小計は0以上の整数。上限は構成と的で決まるため、超えたときは拒否せず効かないとする。空(null)に戻す変更は無い。
  if p_changes ? 'total' and (
    jsonb_typeof(p_changes -> 'total') <> 'number'
    or (p_changes #>> '{total}') !~ '^[0-9]{1,15}$'
  ) then
    raise exception 'distance_total_invalid' using errcode = 'PT422';
  end if;

  -- 規則の判定: 削除済みのラウンド・距離は全項目が効かない。
  if v_round_disabled_at is not null or v_distance_disabled_at is not null then
    return jsonb_build_object(
      'applied', false, 'applied_fields', null::text[],
      'rejected_fields', '[]'::jsonb, 'reason', 'DISABLED'
    );
  end if;

  -- Marked/Unmarkedを距離(m)より先に判定する。同じ操作の項目は同じ確定の順序なので、Markedの判定には同じ操作の距離(m)(保存後の値)を使う。
  -- 距離(m)を空にする変更は、Markedと同時には上のPT422で弾いている。
  if p_changes ? 'is_marked' then
    v_new_is_marked := (p_changes ->> 'is_marked')::boolean;
    if (not v_new_is_marked and v_format <> 'field')
      or (v_new_is_marked and (case when p_changes ? 'distance' then (p_changes #>> '{distance}')::bigint else v_distance end) is null) then
      v_rejected := v_rejected || jsonb_build_object('field', 'is_marked', 'reason', 'INVARIANT');
    else
      v_applied := array_append(v_applied, 'is_marked');
      v_is_marked := v_new_is_marked;
    end if;
  end if;

  if p_changes ? 'distance' then
    v_new_distance := (p_changes #>> '{distance}')::bigint;
    if v_new_distance is null and v_is_marked then
      v_rejected := v_rejected || jsonb_build_object('field', 'distance', 'reason', 'INVARIANT');
    else
      v_applied := array_append(v_applied, 'distance');
      v_distance := v_new_distance;
    end if;
  end if;

  -- 入力方式の切り替え。距離の行のロックの下で、その時点の矢から小計を求める(先に確定した矢は和に含まれ、後に届いた矢は小計入力の距離への記録として効かない)。
  if p_changes ? 'mode' then
    v_new_mode := p_changes ->> 'mode';
    v_applied := array_append(v_applied, 'mode');
    if v_new_mode <> v_mode then
      v_mode_switched := true;
      if v_new_mode = 'total' then
        select sum(s.score_int) into v_total from shots s where s.distance_id = p_distance_id;
        insert into shot_events (
          event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number
        )
        select gen_random_uuid(), v_round_id, p_distance_id, s.end_number, s.shot_number, 'CLEARED', auth.uid(), s.shooter_number
        from shots s
        where s.distance_id = p_distance_id
        order by s.end_number, s.shot_number;
        delete from shots where distance_id = p_distance_id;
      else
        v_total := null;
      end if;
      v_mode := v_new_mode;
    end if;
  end if;

  if p_changes ? 'config' then
    -- 射数/エンドの上限は、各矢が新しい範囲のマスにあることで守る(マスごとに1行)。
    if exists (
      select 1 from shots s
      where s.distance_id = p_distance_id
        and not shot_fits(v_new_target_face_id, v_new_total_ends, v_new_arrows_per_end, s.end_number, s.shot_number, s.score_str, s.score_int)
    ) or (
      v_total is not null
      and v_total > distance_total_limit(v_new_target_face_id, v_new_total_ends, v_new_arrows_per_end)
    ) then
      v_rejected := v_rejected || jsonb_build_object('field', 'config', 'reason', 'UNFIT');
    else
      v_applied := array_append(v_applied, 'config');
      v_total_ends := v_new_total_ends;
      v_arrows_per_end := v_new_arrows_per_end;
      v_target_face_id := v_new_target_face_id;
    end if;
  end if;

  if p_changes ? 'total' then
    v_new_total := (p_changes #>> '{total}')::bigint;
    if v_mode <> 'total'
      or v_new_total > distance_total_limit(v_target_face_id, v_total_ends, v_arrows_per_end) then
      v_rejected := v_rejected || jsonb_build_object('field', 'total', 'reason', 'UNFIT');
    else
      v_applied := array_append(v_applied, 'total');
      v_total := v_new_total;
    end if;
  end if;

  if cardinality(v_applied) = 0 then
    return jsonb_build_object(
      'applied', false, 'applied_fields', '[]'::jsonb,
      'rejected_fields', v_rejected, 'reason', null::text
    );
  end if;

  -- 今と同じ入力方式は効くが何も変えないので、ほかに効いた項目が無ければ、履歴も行も書かない。
  if not v_mode_switched and v_applied <@ array['mode'] then
    return jsonb_build_object(
      'applied', true, 'applied_fields', to_jsonb(v_applied),
      'rejected_fields', v_rejected, 'reason', null::text
    );
  end if;

  insert into distance_events (
    event_id, round_id, distance_id, type, author_id, set_fields,
    position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, mode, total
  )
  select
    p_distance_event_id, v_round_id, p_distance_id, 'UPDATED', auth.uid(),
    array(
      select f from unnest(array['distance', 'is_marked', 'total_ends', 'arrows_per_end', 'target_face_id', 'mode', 'total']) f
      where (f = 'distance' and 'distance' = any (v_applied))
        or (f = 'is_marked' and 'is_marked' = any (v_applied))
        or (f in ('total_ends', 'arrows_per_end', 'target_face_id') and 'config' = any (v_applied))
        or (f = 'mode' and v_mode_switched)
        or (f = 'total' and ('total' = any (v_applied) or v_mode_switched))
    ),
    position_key,
    case when 'distance' = any (v_applied) then v_distance end,
    case when 'is_marked' = any (v_applied) then v_is_marked end,
    case when 'config' = any (v_applied) then v_new_total_ends end,
    case when 'config' = any (v_applied) then v_new_arrows_per_end end,
    case when 'config' = any (v_applied) then v_new_target_face_id end,
    case when v_mode_switched then v_mode end,
    case when 'total' = any (v_applied) or v_mode_switched then v_total end
  from distances where id = p_distance_id;

  update distances
  set
    distance = case when 'distance' = any (v_applied) then v_distance else distance end,
    is_marked = case when 'is_marked' = any (v_applied) then v_is_marked else is_marked end,
    total_ends = case when 'config' = any (v_applied) then v_new_total_ends else total_ends end,
    arrows_per_end = case when 'config' = any (v_applied) then v_new_arrows_per_end else arrows_per_end end,
    target_face_id = case when 'config' = any (v_applied) then v_new_target_face_id else target_face_id end,
    mode = case when v_mode_switched then v_mode else mode end,
    total = case when 'total' = any (v_applied) or v_mode_switched then v_total else total end
  where id = p_distance_id;

  return jsonb_build_object(
    'applied', true, 'applied_fields', to_jsonb(v_applied),
    'rejected_fields', v_rejected, 'reason', null::text
  );
end;
$_$;

-- 矢の記録。小計入力の距離への記録は効かない(UNFIT)。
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
  -- 記録の操作は、点数と射手の番号の両方を書く。
  v_applied constant text[] := array['score', 'shooter_number'];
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
      shooter_number, score_str, score_int, set_fields
    )
    values (
      (v_shot ->> 'shot_event_id')::uuid, v_round_id, v_distance_id, v_end, v_shot_number, 'RECORDED', auth.uid(),
      v_shooter_number, v_score_str, v_score_int, v_applied
    );

    insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    values (v_round_id, v_distance_id, v_end, v_shot_number, v_shooter_number, v_score_str, v_score_int)
    on conflict (distance_id, end_number, shot_number) do update
    set score_str = excluded.score_str, score_int = excluded.score_int, shooter_number = excluded.shooter_number;

    v_results := v_results || jsonb_build_object(
      'applied', true, 'applied_fields', to_jsonb(v_applied),
      'rejected_fields', '[]'::jsonb, 'reason', null::text
    );
  end loop;

  return v_results;
end;
$_$;

-- ラウンドの分離。ラウンドの種類と射数、距離の入力方式と小計も写す。小計は、距離の作成の後の更新として記録する。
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
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    select v_new_round_id, c.new_id, s.end_number, s.shot_number, s.shooter_number, s.score_str, s.score_int
    from copies c
    join public.shots s on s.distance_id = c.old_id
    returning distance_id, end_number, shot_number, shooter_number, score_str, score_int
  )
  insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number, score_str, score_int, set_fields)
  select gen_random_uuid(), v_new_round_id, s.distance_id, s.end_number, s.shot_number, 'RECORDED', auth.uid(), s.shooter_number, s.score_str, s.score_int, array['score', 'shooter_number']
  from new_shots s;

  perform public.leave_round(p_round_id);
  return v_new_round_id;
end;
$$;

-- 点数一覧(ラウンド単位)。各ラウンドに種類(mode)と射数(arrow_count)を足す。合計点と小計は小計の関数で求める。
-- 得点順では、近射を向きに関わらず得点のあるラウンドの後に並べる。近射の並びの値を、どの合計点よりも後に来る値(1e15)にする。近射の合計点は0で返す。
CREATE OR REPLACE FUNCTION public.rounds_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    candidates as (
      select
        r.id,
        r.name,
        r.date,
        r.format,
        r.bow_type,
        r.mode,
        r.arrow_count,
        r.created_at,
        t.total,
        case
          when p.score_dir is null then (r.date - date '2000-01-01')::numeric * p.date_dir
          when r.mode = 'blank_bale' then 1e15
          else t.total * p.score_dir
        end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
      cross join lateral (
        select coalesce(sum(distance_subtotal(d.id, d.total)), 0) as total
        from distances d
        where d.round_id = r.id
          and d.disabled_at is null
      ) t
    ),
    origin as (
      select
        (p_after->>'v1')::numeric as v1,
        (p_after->>'v2')::numeric as v2,
        (p_after->>'created_at')::timestamptz as created_at,
        (p_after->>'id')::uuid as id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as rn
      from candidates c, origin o
      where p_after is null
        or (c.v1, c.v2) > (o.v1, o.v2)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.id > o.id)
      order by rn
      limit p_limit + 1
    )
  select jsonb_build_object(
    'rounds', coalesce(
      jsonb_agg(
        jsonb_build_object('id', page.id, 'name', page.name, 'date', page.date, 'format', page.format, 'bow_type', page.bow_type,
          'mode', page.mode, 'arrow_count', page.arrow_count, 'total', page.total, 'distances', ds.distances,
          'owned', exists (select 1 from round_owners ro where ro.round_id = page.id and ro.user_id = auth.uid()),
          'owner_names', (select coalesce(jsonb_agg(u.name order by ro.created_at, ro.user_id), '[]'::jsonb)
            from round_owners ro join users u on u.id = ro.user_id
            where ro.round_id = page.id and u.name is not null))
        order by page.rn
      ) filter (where page.rn <= p_limit),
      '[]'::jsonb
    ),
    'after', case when count(*) > p_limit then (
      select jsonb_build_object('v1', l.v1, 'v2', l.v2, 'created_at', l.created_at, 'id', l.id)
      from page l
      where l.rn = p_limit
    ) end
  )
  from page
  cross join lateral (
    select coalesce(jsonb_agg(
      jsonb_build_object('distance', d.distance, 'is_marked', d.is_marked, 'total', distance_subtotal(d.id, d.total))
      order by d.position_key, d.id), '[]'::jsonb) as distances
    from distances d
    where d.round_id = page.id and d.disabled_at is null and page.rn <= p_limit
  ) ds;
$$;

-- 点数一覧(距離単位)。小計は小計の関数で求める。近射は距離を持たないので出ない。
CREATE OR REPLACE FUNCTION public.distances_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distance jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    candidates as (
      select
        d.id,
        r.id as round_id,
        r.name,
        r.date,
        r.format,
        r.bow_type,
        r.created_at,
        d.position_key,
        d.distance,
        d.is_marked,
        t.total,
        case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, null, p_owner_ids) r
      join distances d on d.round_id = r.id and d.disabled_at is null
      cross join lateral (
        select distance_subtotal(d.id, d.total) as total
      ) t
      where p_distance is null or (
        d.is_marked
        and d.distance = (p_distance->>'distance')::bigint
        and (p_distance->>'target_face_id' is null or d.target_face_id = (p_distance->>'target_face_id')::uuid))
    ),
    origin as (
      select
        (p_after->>'v1')::numeric as v1,
        (p_after->>'v2')::numeric as v2,
        (p_after->>'created_at')::timestamptz as created_at,
        (p_after->>'round_id')::uuid as round_id,
        (p_after->>'position_key') collate "C" as position_key,
        (p_after->>'id')::uuid as id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.round_id, c.position_key, c.id) as rn
      from candidates c, origin o
      where p_after is null
        or (c.v1, c.v2) > (o.v1, o.v2)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and (c.round_id, c.position_key, c.id) > (o.round_id, o.position_key, o.id))
      order by rn
      limit p_limit + 1
    )
  select jsonb_build_object(
    'distances', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'round_id', round_id,
          'name', name,
          'date', date,
          'format', format,
          'bow_type', bow_type,
          'distance', distance,
          'is_marked', is_marked,
          'total', total,
          'owner_names', (select coalesce(jsonb_agg(u.name order by ro.created_at, ro.user_id), '[]'::jsonb)
            from round_owners ro join users u on u.id = ro.user_id
            where ro.round_id = page.round_id and u.name is not null)
        )
        order by rn
      ) filter (where rn <= p_limit),
      '[]'::jsonb
    ),
    'after', case when count(*) > p_limit then (
      select jsonb_build_object('v1', l.v1, 'v2', l.v2, 'created_at', l.created_at, 'round_id', l.round_id, 'position_key', l.position_key, 'id', l.id)
      from page l
      where l.rn = p_limit
    ) end
  )
  from page;
$$;

-- 点数一覧のCSV出力の読み取り。並び順はrounds_listと同じく、得点順では近射を末尾に置く。
-- 項目に、ラウンドの種類と射数(mode、arrowCount)、距離の入力方式と小計(mode、total)を足す。
CREATE OR REPLACE FUNCTION public.rounds_export(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_ids uuid[], p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    scope as (
      select r.id, r.date, r.mode, r.created_at
      from history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
    ),
    ordered as (
      select
        c.id,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as n
      from (
        select
          r.id,
          r.created_at,
          case
            when p.score_dir is null then (r.date - date '2000-01-01')::numeric * p.date_dir
            when r.mode = 'blank_bale' then 1e15
            else t.total * p.score_dir
          end as v1,
          case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
        from p, scope r
        cross join lateral (
          select coalesce(sum(distance_subtotal(d.id, d.total)), 0) as total
          from distances d
          where p.score_dir is not null
            and d.round_id = r.id
            and d.disabled_at is null
        ) t
        where p_ids is null
      ) c
    ),
    -- 内容を作る対象。対象のラウンドに含まれるものに絞ってから、内容を作る。
    targets as materialized (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
      where u.id in (select s.id from scope s)
    ),
    items as (
      select
        t.n,
        jsonb_build_object('name', r.name, 'roundDate', r.date, 'format', r.format, 'bowType', r.bow_type,
          'mode', r.mode, 'arrowCount', r.arrow_count, 'distances', ds.distances) as item
      from targets t
      join rounds r on r.id = t.id
      cross join lateral (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'number', d.n, 'isMarked', d.is_marked, 'distance', d.distance,
            'arrowsPerEnd', d.arrows_per_end, 'totalEnds', d.total_ends, 'targetFaceId', d.target_face_id,
            'mode', d.mode, 'total', d.total,
            'shots', (
              select coalesce(jsonb_agg(
                jsonb_build_object(
                  'endNumber', s.end_number, 'shotNumber', s.shot_number, 'scoreStr', s.score_str, 'scoreInt', s.score_int,
                  'shooterNumber', s.shooter_number, 'shooterName', n.name)
                order by s.end_number, s.shot_number), '[]'::jsonb)
              from shots s
              left join (
                select ro.shooter_number, u.name
                from round_owners ro
                join users u on u.id = ro.user_id
                where ro.round_id = r.id
              ) n on n.shooter_number = s.shooter_number
              where s.distance_id = d.id
            ))
          order by d.n), '[]'::jsonb) as distances
        from (
          select dd.*, row_number() over (order by dd.position_key, dd.id) as n
          from distances dd
          where dd.round_id = r.id
            and dd.disabled_at is null
        ) d
      ) ds
    )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(o.id order by o.n) from ordered o), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i.item order by i.n) from items i), '[]'::jsonb)
  );
$$;

commit;
