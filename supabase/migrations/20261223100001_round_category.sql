-- ラウンドの区分・天気・風(rounds/design.md「区分・天気・風」)。ラウンドの行と変更の履歴に3つの項目を足し、作成、設定の保存、複製を合わせる。
-- 既存のRPCの引数と応答の形は残す。設定の保存の変更に足す3つのキーは任意で、キーが無い変更は項目を変えない(開いたままの古い版の画面が、新しいDBのRPCを呼ぶため)。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 区分(practice: 練習、match: 試合)は必ず値を持ち、既存のラウンドは練習になる。天気と風のNULLは未設定。
ALTER TABLE public.rounds
    ADD COLUMN category text DEFAULT 'practice'::text NOT NULL
        CONSTRAINT rounds_category_check CHECK (category IN ('practice', 'match')),
    ADD COLUMN weather text
        CONSTRAINT rounds_weather_check CHECK (weather IN ('sunny', 'cloudy', 'light_rain', 'rain', 'snow')),
    ADD COLUMN wind text
        CONSTRAINT rounds_wind_check CHECK (wind IN ('calm', 'weak', 'medium', 'strong'));

-- 変更の履歴。作成の行は作成したときの値、更新の行は`set_fields`に挙げた項目の値を持つ。区分の導入前の作成の行はNULLのまま残る。
-- 更新の行の天気と風のNULLは、未設定へ戻した値。値の規則は、ほかの履歴の項目と同じくRPCが保つ。
ALTER TABLE public.round_events
    ADD COLUMN category text
        CONSTRAINT round_events_category_check CHECK (category IS NULL OR category IN ('practice', 'match')),
    ADD COLUMN weather text
        CONSTRAINT round_events_weather_check CHECK (weather IS NULL OR weather IN ('sunny', 'cloudy', 'light_rain', 'rain', 'snow')),
    ADD COLUMN wind text
        CONSTRAINT round_events_wind_check CHECK (wind IS NULL OR wind IN ('calm', 'weak', 'medium', 'strong'));

-- 作成。作る履歴の行に区分を練習で書く。引数は足さず、天気と風は未設定である。
CREATE OR REPLACE FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb, p_mode text DEFAULT 'target'::text) RETURNS jsonb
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
  insert into round_events (event_id, round_id, type, author_id, name, date, format, bow_type, category, mode, arrow_count)
  values (p_round_event_id, p_id, 'CREATED', auth.uid(), p_name, p_date, p_format, p_bow_type, 'practice', p_mode, v_arrow_count)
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

-- ラウンドの更新。変更の項目に区分(category)、天気(weather)、風(wind)を足す。天気と風のnullは未設定へ戻す変更で、効いた項目に含める。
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
  v_category text;
  v_weather text;
  v_wind text;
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
    where k not in ('name', 'date', 'format', 'bow_type', 'status', 'arrow_count', 'category', 'weather', 'wind')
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
  -- 区分は語彙の文字列。天気と風は語彙の文字列か、JSONのnull(未設定へ戻す)。
  if p_changes ? 'category' and (
    jsonb_typeof(p_changes -> 'category') <> 'string'
    or (p_changes ->> 'category') not in ('practice', 'match')
  ) then
    raise exception 'round_category_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'weather' and (
    jsonb_typeof(p_changes -> 'weather') not in ('string', 'null')
    or (p_changes ->> 'weather') not in ('sunny', 'cloudy', 'light_rain', 'rain', 'snow')
  ) then
    raise exception 'round_weather_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'wind' and (
    jsonb_typeof(p_changes -> 'wind') not in ('string', 'null')
    or (p_changes ->> 'wind') not in ('calm', 'weak', 'medium', 'strong')
  ) then
    raise exception 'round_wind_invalid' using errcode = 'PT422';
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
  v_category := p_changes ->> 'category';
  v_weather := p_changes ->> 'weather';
  v_wind := p_changes ->> 'wind';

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
  if p_changes ? 'category' then
    v_applied := array_append(v_applied, 'category');
  end if;
  if p_changes ? 'weather' then
    v_applied := array_append(v_applied, 'weather');
  end if;
  if p_changes ? 'wind' then
    v_applied := array_append(v_applied, 'wind');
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

  insert into round_events (event_id, round_id, type, author_id, set_fields, name, date, format, bow_type, category, weather, wind, status, arrow_count)
  values (
    p_round_event_id, p_round_id, 'UPDATED', auth.uid(), v_applied,
    case when 'name' = any (v_applied) then v_name end,
    case when 'date' = any (v_applied) then v_date end,
    case when 'format' = any (v_applied) then v_new_format end,
    case when 'bow_type' = any (v_applied) then v_bow_type end,
    case when 'category' = any (v_applied) then v_category end,
    case when 'weather' = any (v_applied) then v_weather end,
    case when 'wind' = any (v_applied) then v_wind end,
    case when 'status' = any (v_applied) then v_status end,
    case when 'arrow_count' = any (v_applied) then v_arrow_count end
  );

  update rounds
  set
    name = case when 'name' = any (v_applied) then v_name else name end,
    date = case when 'date' = any (v_applied) then v_date else date end,
    format = case when 'format' = any (v_applied) then v_new_format else format end,
    bow_type = case when 'bow_type' = any (v_applied) then v_bow_type else bow_type end,
    category = case when 'category' = any (v_applied) then v_category else category end,
    weather = case when 'weather' = any (v_applied) then v_weather else weather end,
    wind = case when 'wind' = any (v_applied) then v_wind else wind end,
    status = case when 'status' = any (v_applied) then v_status else status end,
    arrow_count = case when 'arrow_count' = any (v_applied) then v_arrow_count else arrow_count end
  where id = p_round_id;

  return jsonb_build_object(
    'applied', true, 'applied_fields', to_jsonb(v_applied),
    'rejected_fields', v_rejected, 'reason', null::text
  );
end;
$_$;

-- ラウンドの分離。区分・天気・風も新しいラウンドへ写し、作成の履歴の行にも書く。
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

  insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type, category, weather, wind, mode, arrow_count)
  values (gen_random_uuid(), v_new_round_id, 'CREATED', auth.uid(), v_round.name, v_round.date, v_round.format, v_round.bow_type, v_round.category, v_round.weather, v_round.wind, v_round.mode, v_round.arrow_count);
  if v_round.status = 'completed' then
    insert into public.round_events (event_id, round_id, type, author_id, set_fields, status)
    values (gen_random_uuid(), v_new_round_id, 'UPDATED', auth.uid(), array['status'], v_round.status);
  end if;

  insert into public.rounds (id, name, date, format, bow_type, category, weather, wind, status, mode, arrow_count, created_at)
  values (v_new_round_id, v_round.name, v_round.date, v_round.format, v_round.bow_type, v_round.category, v_round.weather, v_round.wind, v_round.status, v_round.mode, v_round.arrow_count, v_round.created_at);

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
