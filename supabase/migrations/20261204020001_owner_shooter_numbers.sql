-- 本番のデータの移行と旧版との互換は考慮しないため、表の削除、行の検査と一意制約の作成の待ちを許す。射手の番号の型はintegerである。
-- squawk-ignore-file ban-drop-table, constraint-missing-not-valid, disallowed-unique-constraint, prefer-bigint-over-int
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 射手の番号は1〜4で、所有者が持つ(持たなくてもよい)。1つのラウンドで同じ番号を持てる所有者は1人である。
ALTER TABLE "public"."round_owners" ADD COLUMN "shooter_number" integer;
ALTER TABLE "public"."round_owners"
    ADD CONSTRAINT "round_owners_shooter_number_range" CHECK ("shooter_number" BETWEEN 1 AND 4),
    ADD CONSTRAINT "round_owners_round_id_shooter_number_key" UNIQUE ("round_id", "shooter_number");

-- 矢と矢の変更履歴の射手の番号は、事前の登録なしに自由に持つ。
ALTER TABLE "public"."shots"
    DROP CONSTRAINT "shots_round_id_shooter_number_fkey",
    ADD CONSTRAINT "shots_shooter_number_range" CHECK ("shooter_number" BETWEEN 1 AND 4);
ALTER TABLE "public"."shot_events"
    DROP CONSTRAINT "shot_events_round_id_shooter_number_fkey",
    ADD CONSTRAINT "shot_events_shooter_number_range" CHECK ("shooter_number" BETWEEN 1 AND 4);

DROP FUNCTION "public"."add_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb");
DROP FUNCTION "public"."assign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb", "p_user_id" "uuid");
DROP FUNCTION "public"."unassign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_user_id" "uuid");
DROP TABLE "public"."round_shooter_events";
DROP TABLE "public"."round_shooters";
DROP FUNCTION "public"."keep_shooter_number"();

-- 所有者の変更履歴。追加、追加の取り消し、番号の変更、離脱、アカウント削除を、操作の後の番号とともに記録する。
CREATE TABLE "public"."round_owner_events" (
    "event_id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "round_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "author_id" uuid NOT NULL,
    "type" text NOT NULL,
    "shooter_number" integer,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "round_owner_events_pkey" PRIMARY KEY ("event_id"),
    CONSTRAINT "round_owner_events_type_check" CHECK ("type" IN ('ADDED', 'NUMBER_CHANGED', 'LEFT', 'ACCOUNT_DELETED', 'ADD_CANCELLED')),
    CONSTRAINT "round_owner_events_shooter_number_range" CHECK ("shooter_number" BETWEEN 1 AND 4),
    CONSTRAINT "round_owner_events_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "public"."rounds"("id"),
    CONSTRAINT "round_owner_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id"),
    CONSTRAINT "round_owner_events_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id")
);

ALTER TABLE "public"."round_owner_events" OWNER TO "postgres";

CREATE INDEX "round_owner_events_round_id_idx" ON "public"."round_owner_events" USING "btree" ("round_id");

CREATE TRIGGER "set_round_owner_events_updated_at" BEFORE UPDATE ON "public"."round_owner_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

ALTER TABLE "public"."round_owner_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_if_readable" ON "public"."round_owner_events" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));
GRANT SELECT ON TABLE "public"."round_owner_events" TO "authenticated";
-- Supabaseの既定権限から、不要な権限を除く。
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."round_owner_events" FROM "service_role";

-- 作成者は射手の番号1を持つ所有者になる。
DROP FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb", "p_shooter_event_id" "uuid");

CREATE FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_round_id uuid := p_id;
  v_distance jsonb;
  v_event_type text;
  v_event_author uuid;
  v_ids uuid[] := '{}';
  v_event_ids uuid[] := '{}';
  v_id uuid;
  v_event_id uuid;
  v_target_face_id uuid;
  v_is_marked boolean;
  v_distance_value numeric;
  v_max constant numeric := 9223372036854775807;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- 重複の判定（契約の検証より先。確定済みの作成の再送が、後から厳しくした検証で拒否されないため）
  select type, author_id into v_event_type, v_event_author
  from round_events where event_id = p_round_event_id;
  if found then
    if v_event_author <> auth.uid() then
      raise exception 'このラウンドを作成した操作ではありません。' using errcode = 'PT403';
    end if;
    if v_event_type <> 'CREATED' then
      raise exception 'イベントIDが作成以外の操作で使われています。' using errcode = 'PT422';
    end if;
    return jsonb_build_object('revision', 1, 'applied', true, 'reason', null::text);
  end if;

  -- 契約の検証
  if p_id is null or p_name is null or p_date is null or p_format is null or p_bow_type is null
    or char_length(p_name) > 50 then
    raise exception 'ラウンドの指定が不正です。' using errcode = 'PT422';
  end if;
  if p_format not in ('outdoor', 'indoor', 'field') then
    raise exception '種別が不正です。' using errcode = 'PT422';
  end if;
  if p_bow_type not in ('recurve', 'compound', 'barebow') then
    raise exception '弓種が不正です。' using errcode = 'PT422';
  end if;
  if p_distances is null or jsonb_typeof(p_distances) <> 'array' then
    raise exception '距離の指定が不正です。' using errcode = 'PT422';
  end if;

  for v_distance in select * from jsonb_array_elements(p_distances)
  loop
    if jsonb_typeof(v_distance) <> 'object'
      or jsonb_typeof(v_distance -> 'distance_event_id') is distinct from 'string'
      or jsonb_typeof(v_distance -> 'id') is distinct from 'string'
      or jsonb_typeof(v_distance -> 'target_face_id') is distinct from 'string'
      or jsonb_typeof(v_distance -> 'position_key') is distinct from 'string'
      or coalesce(v_distance ->> 'position_key', '') = ''
      or jsonb_typeof(v_distance -> 'is_marked') is distinct from 'boolean'
      or jsonb_typeof(v_distance -> 'total_ends') is distinct from 'number'
      or jsonb_typeof(v_distance -> 'arrows_per_end') is distinct from 'number'
      or jsonb_typeof(v_distance -> 'distance') not in ('number', 'null') then
      raise exception '距離の指定が不正です。' using errcode = 'PT422';
    end if;

    begin
      v_event_id := (v_distance ->> 'distance_event_id')::uuid;
      v_id := (v_distance ->> 'id')::uuid;
      v_target_face_id := (v_distance ->> 'target_face_id')::uuid;
    exception when invalid_text_representation then
      raise exception '距離の指定が不正です。' using errcode = 'PT422';
    end;

    v_is_marked := (v_distance ->> 'is_marked')::boolean;
    v_distance_value := (v_distance ->> 'distance')::numeric;
    if (v_distance ->> 'total_ends')::numeric < 1
      or (v_distance ->> 'total_ends')::numeric > v_max
      or (v_distance ->> 'total_ends')::numeric <> trunc((v_distance ->> 'total_ends')::numeric)
      or (v_distance ->> 'arrows_per_end')::numeric < 1
      or (v_distance ->> 'arrows_per_end')::numeric > v_max
      or (v_distance ->> 'arrows_per_end')::numeric <> trunc((v_distance ->> 'arrows_per_end')::numeric)
      or (v_distance_value is not null and (
        v_distance_value < 1 or v_distance_value > v_max or v_distance_value <> trunc(v_distance_value)
      )) then
      raise exception '距離の指定が不正です。' using errcode = 'PT422';
    end if;
    if distance_config_over_limit(
      v_distance_value, (v_distance ->> 'total_ends')::numeric, (v_distance ->> 'arrows_per_end')::numeric
    ) then
      raise exception '距離・総エンド数・矢数が上限を超えています。' using errcode = 'PT422';
    end if;
    if v_is_marked and v_distance_value is null then
      raise exception 'Markedの距離には距離(m)が必要です。' using errcode = 'PT422';
    end if;
    if p_format <> 'field' and not v_is_marked then
      raise exception 'Unmarkedの距離はフィールド種別でのみ使用できます。' using errcode = 'PT422';
    end if;
    if not exists (select 1 from target_faces where id = v_target_face_id) then
      raise exception '指定された的が存在しません。' using errcode = 'PT422';
    end if;
    if v_id = any (v_ids) or v_event_id = any (v_event_ids) then
      raise exception '距離のID・イベントIDが重複しています。' using errcode = 'PT422';
    end if;
    if exists (select 1 from distances where id = v_id) then
      raise exception '既に存在する距離IDです。' using errcode = 'PT422';
    end if;
    if exists (select 1 from distance_events where event_id = v_event_id) then
      raise exception '既に使われている距離のイベントIDです。' using errcode = 'PT422';
    end if;
    v_ids := v_ids || v_id;
    v_event_ids := v_event_ids || v_event_id;
  end loop;

  if exists (select 1 from rounds where id = p_id) then
    raise exception '既に存在するラウンドIDです。' using errcode = 'PT422';
  end if;

  -- 記録
  insert into round_events (event_id, round_id, type, author_id, revision, name, date, format, bow_type)
  values (p_round_event_id, v_round_id, 'CREATED', auth.uid(), 1, p_name, p_date, p_format, p_bow_type)
  on conflict (event_id) do nothing;

  if not found then
    return jsonb_build_object('revision', 1, 'applied', true, 'reason', null::text);
  end if;

  insert into rounds (id, name, date, format, bow_type, revision)
  values (v_round_id, p_name, p_date, p_format, p_bow_type, 1);

  insert into round_owners (round_id, user_id, shooter_number)
  values (v_round_id, auth.uid(), 1);

  insert into round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (v_round_id, auth.uid(), auth.uid(), 'ADDED', 1);

  for v_distance in select * from jsonb_array_elements(p_distances)
  loop
    insert into distance_events (
      event_id, round_id, distance_id, type, author_id, revision,
      position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
    )
    values (
      (v_distance ->> 'distance_event_id')::uuid, v_round_id, (v_distance ->> 'id')::uuid, 'CREATED', auth.uid(), 1,
      v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint, (v_distance ->> 'is_marked')::boolean,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint, (v_distance ->> 'target_face_id')::uuid
    );

    insert into distances (
      id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked, revision
    )
    values (
      (v_distance ->> 'id')::uuid, v_round_id, v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint,
      (v_distance ->> 'target_face_id')::uuid, (v_distance ->> 'is_marked')::boolean, 1
    );
  end loop;

  return jsonb_build_object('revision', 1, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb") TO "authenticated";

-- 矢の記録。射手の番号は自由で、権限はラウンドの所有者であることだけで決まる。
CREATE OR REPLACE FUNCTION public.record_shots(p_shots jsonb) returns jsonb
language plpgsql security definer
set search_path to 'public'
as $_$
declare
  v_shot jsonb;
  v_distance_id uuid;
  v_round_id uuid;
  v_round_disabled_at timestamptz;
  v_distance_disabled_at timestamptz;
  v_total_ends bigint;
  v_arrows_per_end bigint;
  v_target_face_id uuid;
  v_end bigint;
  v_shot_number bigint;
  v_score_str text;
  v_score_int bigint;
  v_shooter_value jsonb;
  v_shooter_numeric numeric;
  v_shooter_number integer;
  v_row_found boolean;
  v_applied text[];
  v_new_revision bigint;
  v_event_revision bigint;
  v_event_set_fields text[];
  v_results jsonb := '[]'::jsonb;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 契約の検証。マス(end_number、shot_number)の無い要素と旧い形(shot_id)の要素は拒否する。
  if p_shots is null or jsonb_typeof(p_shots) <> 'array' or jsonb_array_length(p_shots) > 100 then
    raise exception '矢の記録は100件以下の配列で指定してください。' using errcode = 'PT422';
  end if;
  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    if jsonb_typeof(v_shot) <> 'object'
      or coalesce(jsonb_typeof(v_shot -> 'distance_id'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'shot_event_id'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'end_number'), '') <> 'number'
      or coalesce(jsonb_typeof(v_shot -> 'shot_number'), '') <> 'number'
      or coalesce(jsonb_typeof(v_shot -> 'score_str'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'score_int'), '') <> 'number'
      or coalesce((v_shot ->> 'distance_id') !~ v_uuid_re, true)
      or coalesce((v_shot ->> 'shot_event_id') !~ v_uuid_re, true)
      or coalesce((v_shot #>> '{end_number}') !~ '^[1-9][0-9]{0,15}$', true)
      or coalesce((v_shot #>> '{shot_number}') !~ '^[1-9][0-9]{0,15}$', true)
      or coalesce((v_shot #>> '{score_int}') !~ '^-?[0-9]{1,15}$', true)
      or (v_shot ->> 'score_str') = '' then
      raise exception '矢の記録の指定が不正です。' using errcode = 'PT422';
    end if;
    -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをintegerにする。
    v_shooter_value := v_shot -> 'shooter_number';
    if v_shooter_value is null or jsonb_typeof(v_shooter_value) <> 'number' then
      raise exception '射手の番号が不正です。' using errcode = 'PT422';
    end if;
    v_shooter_numeric := (v_shooter_value #>> '{}')::numeric;
    if v_shooter_numeric < 1 or v_shooter_numeric > 4 or v_shooter_numeric <> trunc(v_shooter_numeric) then
      raise exception '射手の番号が不正です。' using errcode = 'PT422';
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
      raise exception 'この距離に矢を記録する権限がありません。' using errcode = 'PT403';
    end if;
  end loop;

  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    v_distance_id := (v_shot ->> 'distance_id')::uuid;
    v_end := (v_shot ->> 'end_number')::bigint;
    v_shot_number := (v_shot ->> 'shot_number')::bigint;
    v_score_str := v_shot ->> 'score_str';
    v_score_int := (v_shot ->> 'score_int')::bigint;
    v_shooter_number := (v_shot ->> 'shooter_number')::numeric::integer;

    select d.round_id, d.disabled_at, d.total_ends, d.arrows_per_end, d.target_face_id, r.disabled_at
      into v_round_id, v_distance_disabled_at, v_total_ends, v_arrows_per_end, v_target_face_id, v_round_disabled_at
    from distances d
    join rounds r on r.id = d.round_id
    where d.id = v_distance_id;

    if not found then
      v_results := v_results || jsonb_build_object(
        'revision', null::bigint, 'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'MISSING'
      );
      continue;
    end if;

    -- 効いた操作の再送は、記録した属性を効いた項目として返す。要素にあって記録に無い属性はREJECTEDとする。
    select revision, set_fields into v_event_revision, v_event_set_fields
    from shot_events where event_id = (v_shot ->> 'shot_event_id')::uuid;
    if found then
      v_applied := coalesce(v_event_set_fields, array['score', 'shooter_number']);
      v_results := v_results || jsonb_build_object(
        'revision', v_event_revision,
        'applied', true,
        'applied_fields', to_jsonb(v_applied),
        'rejected_fields', (
          select coalesce(jsonb_agg(jsonb_build_object('field', k, 'reason', 'REJECTED')), '[]'::jsonb)
          from unnest(array['score', 'shooter_number']) k
          where k <> all (v_applied)
        ),
        'reason', null::text
      );
      continue;
    end if;

    if v_round_disabled_at is not null or v_distance_disabled_at is not null then
      v_results := v_results || jsonb_build_object(
        'revision', null::bigint, 'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'DISABLED'
      );
      continue;
    end if;

    -- 現在の構成に収まらないマス・点数は効かせない。射数/エンドの上限は、この範囲の判定と主キーで守る。
    if not shot_fits(v_target_face_id, v_total_ends, v_arrows_per_end, v_end, v_shot_number, v_score_str, v_score_int) then
      v_results := v_results || jsonb_build_object(
        'revision', null::bigint, 'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'UNFIT'
      );
      continue;
    end if;

    v_row_found := exists (
      select 1 from shots
      where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number
    );
    v_applied := array['score', 'shooter_number'];

    -- マスの履歴と射影の両方のrevisionを見て採番する。
    select greatest(
      (select max(e.revision) from shot_events e
        where e.distance_id = v_distance_id and e.end_number = v_end and e.shot_number = v_shot_number),
      (select s.revision from shots s
        where s.distance_id = v_distance_id and s.end_number = v_end and s.shot_number = v_shot_number),
      0
    ) + 1 into v_new_revision;

    insert into shot_events (
      event_id, round_id, distance_id, end_number, shot_number, type, author_id, revision,
      shooter_number, score_str, score_int, set_fields
    )
    values (
      (v_shot ->> 'shot_event_id')::uuid, v_round_id, v_distance_id, v_end, v_shot_number, 'RECORDED', auth.uid(),
      v_new_revision, v_shooter_number, v_score_str, v_score_int, v_applied
    );

    if v_row_found then
      update shots
      set
        score_str = v_score_str,
        score_int = v_score_int,
        shooter_number = v_shooter_number,
        revision = v_new_revision,
        disabled_at = null
      where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number;
    else
      insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int, revision)
      values (v_round_id, v_distance_id, v_end, v_shot_number, v_shooter_number, v_score_str, v_score_int, v_new_revision);
    end if;

    v_results := v_results || jsonb_build_object(
      'revision', v_new_revision, 'applied', true, 'applied_fields', to_jsonb(v_applied),
      'rejected_fields', '[]'::jsonb, 'reason', null::text
    );
  end loop;

  return v_results;
end;
$_$;

-- 所有者を加える。加える時点で、呼び出し元と同じチームのメンバーだけを加えられる。
CREATE OR REPLACE FUNCTION "public"."add_round_owner"("p_round_id" uuid, "p_user_id" uuid) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_round_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_round_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドに所有者を加える権限がありません。' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;
  if exists (select 1 from round_owners where round_id = p_round_id and user_id = p_user_id) then
    return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
  end if;
  if not exists (
    select 1
    from team_members mine
    join team_members theirs on theirs.team_id = mine.team_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user_id
  ) then
    raise exception '所有者に加えられるのは、同じチームのメンバーだけです。' using errcode = 'PT403';
  end if;

  insert into round_owners (round_id, user_id) values (p_round_id, p_user_id);
  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, p_user_id, auth.uid(), 'ADDED');

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

-- 射手の番号の変更。番号がnullなら外す。別の所有者が持つ番号を指定すると、その所有者の番号は外れる。
-- 引数に既定値は持たせない(省略で番号が外れないようにする)。同じ番号の指定は何もしないため、操作のIDを持たない。
CREATE FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" jsonb) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_shooter_numeric numeric;
  v_shooter_number integer;
  v_current_number integer;
  v_previous_user_id uuid;
  v_round_disabled_at timestamptz;
begin
  if p_round_id is null or p_user_id is null then
    raise exception '射手の番号の変更の指定が不正です。' using errcode = 'PT422';
  end if;
  -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをintegerにする。
  if p_shooter_number is not null and jsonb_typeof(p_shooter_number) <> 'null' then
    if jsonb_typeof(p_shooter_number) <> 'number' then
      raise exception '射手の番号が不正です。' using errcode = 'PT422';
    end if;
    v_shooter_numeric := (p_shooter_number #>> '{}')::numeric;
    if v_shooter_numeric < 1 or v_shooter_numeric > 4 or v_shooter_numeric <> trunc(v_shooter_numeric) then
      raise exception '射手の番号が不正です。' using errcode = 'PT422';
    end if;
    v_shooter_number := v_shooter_numeric::integer;
  end if;

  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_round_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドの射手の番号を変更する権限がありません。' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;

  select shooter_number into v_current_number
  from round_owners
  where round_id = p_round_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'NOT_OWNER');
  end if;
  if v_current_number is not distinct from v_shooter_number then
    return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
  end if;

  -- 指定の番号を持つ別の所有者から、先に番号を外す。番号の指定がnullなら、当たる行は無い。
  update round_owners set shooter_number = null
  where round_id = p_round_id and shooter_number = v_shooter_number
  returning user_id into v_previous_user_id;
  if found then
    insert into round_owner_events (round_id, user_id, author_id, type)
    values (p_round_id, v_previous_user_id, auth.uid(), 'NUMBER_CHANGED');
  end if;

  update round_owners set shooter_number = v_shooter_number
  where round_id = p_round_id and user_id = p_user_id;
  insert into round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (p_round_id, p_user_id, auth.uid(), 'NUMBER_CHANGED', v_shooter_number);

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" jsonb) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" jsonb) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" jsonb) TO "authenticated";

-- ラウンドから外れる。記録してから所有者の行を削除する。ほかに所有者がいなければ、所有者の検査が拒否し、記録も残らない。
DROP FUNCTION "public"."leave_round"("p_event_id" "uuid", "p_round_id" "uuid");

CREATE FUNCTION "public"."leave_round"("p_round_id" uuid) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  perform 1 from users where id = auth.uid() for key share;

  perform 1 from rounds where id = p_round_id for update;
  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;

  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドから外れる権限がありません。' using errcode = 'PT403';
  end if;

  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, auth.uid(), auth.uid(), 'LEFT');

  delete from round_owners where round_id = p_round_id and user_id = auth.uid();

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."leave_round"("p_round_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."leave_round"("p_round_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."leave_round"("p_round_id" uuid) TO "authenticated";

-- 呼び出し元が追加した、呼び出し元以外の今の所有者と、その追加の日時。今の所有は、最後の追加の履歴が作る。
CREATE FUNCTION "public"."own_round_owner_additions"("p_round_id" uuid)
    RETURNS TABLE ("user_id" uuid, "added_at" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select ro.user_id, added.created_at
  from round_owners ro
  cross join lateral (
    select e.author_id, e.created_at
    from round_owner_events e
    where e.round_id = ro.round_id and e.user_id = ro.user_id and e.type = 'ADDED'
    order by e.created_at desc
    limit 1
  ) added
  where ro.round_id = p_round_id and ro.user_id <> auth.uid() and added.author_id = auth.uid();
$$;

ALTER FUNCTION "public"."own_round_owner_additions"("p_round_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."own_round_owner_additions"("p_round_id" uuid) FROM PUBLIC, "anon", "authenticated", "service_role";

-- 呼び出し元が今、追加を取り消せる所有者。追加から15分以内に限る。呼び出し元がラウンドの所有者でなければ空。
CREATE FUNCTION "public"."cancellable_round_owner_ids"("p_round_id" uuid) RETURNS uuid[]
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(array_agg(a.user_id), '{}')
  from own_round_owner_additions(p_round_id) a
  where is_round_editor(p_round_id) and a.added_at >= clock_timestamp() - interval '15 minutes';
$$;

ALTER FUNCTION "public"."cancellable_round_owner_ids"("p_round_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."cancellable_round_owner_ids"("p_round_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."cancellable_round_owner_ids"("p_round_id" uuid) TO "authenticated";

-- 所有者の追加の取り消し。追加した本人が、追加から15分以内に限り、対象を所有者から外す。矢はその番号のまま残る。
CREATE FUNCTION "public"."cancel_round_owner_addition"("p_round_id" uuid, "p_user_id" uuid) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_round_disabled_at timestamptz;
  v_added_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_round_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドの所有者の追加を取り消す権限がありません。' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;
  if not exists (select 1 from round_owners where round_id = p_round_id and user_id = p_user_id) then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'NOT_OWNER');
  end if;

  select a.added_at into v_added_at
  from own_round_owner_additions(p_round_id) a
  where a.user_id = p_user_id;

  if v_added_at is null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'NOT_ADDER');
  end if;
  if v_added_at < clock_timestamp() - interval '15 minutes' then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'EXPIRED');
  end if;

  delete from round_owners where round_id = p_round_id and user_id = p_user_id;
  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, p_user_id, auth.uid(), 'ADD_CANCELLED');

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."cancel_round_owner_addition"("p_round_id" uuid, "p_user_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."cancel_round_owner_addition"("p_round_id" uuid, "p_user_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."cancel_round_owner_addition"("p_round_id" uuid, "p_user_id" uuid) TO "authenticated";

-- アカウント削除の本体。
CREATE OR REPLACE FUNCTION "public"."purge_account"(target_user_id uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY INVOKER
    SET "search_path" TO ''
    AS $$
declare
  v_deleted_user constant uuid := '00000000-0000-4000-8000-000000000001';
  v_round_ids uuid[];
  v_deleted_round_ids uuid[];
begin
  if target_user_id is null or target_user_id = v_deleted_user then
    raise exception 'account_purge_forbidden';
  end if;

  if not exists (select 1 from auth.users where id = target_user_id) then
    return;
  end if;

  -- 利用者、チーム、ラウンドの順にロックし、同じ種類の複数の行はID順にする。
  -- 同時の削除で、所有者のいないチームとラウンドを残さない。
  perform 1 from public.users where id = target_user_id for update;
  perform 1 from public.teams t
  where t.id in (select tm.team_id from public.team_members tm where tm.user_id = target_user_id)
  order by t.id
  for update;

  -- 所有者が自分1人のチームがあれば、チームの所有者の検査が拒否する。
  delete from public.team_members where user_id = target_user_id;

  select coalesce(array_agg(related.round_id), '{}')
  into v_round_ids
  from (
    select ru.round_id from public.round_owners ru where ru.user_id = target_user_id
    union
    select e.round_id from public.round_events e where e.author_id = target_user_id
    union
    select e.round_id from public.round_owner_events e
      where e.author_id = target_user_id or e.user_id = target_user_id
    union
    select e.round_id from public.distance_events e where e.author_id = target_user_id
    union
    select e.round_id from public.shot_events e where e.author_id = target_user_id
  ) as related;

  perform 1 from public.rounds r where r.id = any (v_round_ids) order by r.id for update;

  -- ロックの後の文で、ほかの所有者の最新の有無を確かめる。
  select coalesce(array_agg(ru.round_id), '{}')
  into v_deleted_round_ids
  from public.round_owners ru
  where ru.user_id = target_user_id
    and not exists (
      select 1
      from public.round_owners other
      where other.round_id = ru.round_id
        and other.user_id <> target_user_id
    );

  delete from public.shot_events where round_id = any (v_deleted_round_ids);
  delete from public.distance_events where round_id = any (v_deleted_round_ids);
  delete from public.round_events where round_id = any (v_deleted_round_ids);
  delete from public.round_owner_events where round_id = any (v_deleted_round_ids);
  delete from public.rounds where id = any (v_deleted_round_ids);

  -- 残るラウンドは、本人の所有者の行を削除して記録する。番号は所有者の行とともに無くなる。
  insert into public.round_owner_events (round_id, user_id, author_id, type)
  select ro.round_id, v_deleted_user, v_deleted_user, 'ACCOUNT_DELETED'
  from public.round_owners ro
  where ro.user_id = target_user_id;

  delete from public.round_owners where user_id = target_user_id;

  update public.shot_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.distance_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_owner_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_owner_events set user_id = v_deleted_user where user_id = target_user_id;

  delete from auth.users where id = target_user_id;
end;
$$;

-- 出力の関数。所有者の権限で読み、返すラウンドの認可を関数内で行う。矢は [エンド, マス番号, 素点, 点数, 射手の番号, 射手の名前] である。名前は、同じ番号の所有者の利用者から引く。
CREATE OR REPLACE FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir,
        coalesce(p_score_direction in ('asc', 'desc'), false) or p_score_min is not null or p_score_max is not null as needs_total
    ),
    ordered as (
      select
        c.id,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as n
      from (
        select
          r.id,
          r.created_at,
          case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
          case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
        cross join lateral (
          select coalesce(sum(s.score_int), 0) as total
          from distances d
          join shots s on s.distance_id = d.id
          where p.needs_total
            and d.round_id = r.id
            and d.disabled_at is null
            and s.disabled_at is null
        ) t
        where p_ids is null
          and (p_score_min is null or t.total >= p_score_min)
          and (p_score_max is null or t.total <= p_score_max)
      ) c
    ),
    targets as (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
    ),
    items as (
      select
        t.n,
        jsonb_build_array(r.id, r.name, r.date, r.format, r.bow_type, ds.distances) as item
      from targets t
      cross join lateral (
        select r.* from rounds r
        where r.id = t.id
          and r.disabled_at is null
          and r.status = 'completed'
          and exists (
          select 1 from round_owners o
          where o.round_id = r.id
            and (o.user_id = auth.uid() or exists (
              select 1 from team_members mate
              join team_members mine on mine.team_id = mate.team_id
              where mate.user_id = o.user_id and mine.user_id = auth.uid()
            ))
        )
      ) r
      cross join lateral (
        select coalesce(jsonb_agg(
          jsonb_build_array(d.n, d.is_marked, d.distance, d.arrows_per_end, d.total_ends, d.target_face_id, (
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int, s.shooter_number, n.name) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            left join (
              select ro.shooter_number, u.name
              from round_owners ro
              join users u on u.id = ro.user_id
              where ro.round_id = r.id
            ) n on n.shooter_number = s.shooter_number
            where s.distance_id = d.id
              and s.disabled_at is null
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

CREATE OR REPLACE FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_distance" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir,
        coalesce(p_score_direction in ('asc', 'desc'), false) or p_score_min is not null or p_score_max is not null as needs_total
    ),
    ordered as (
      select
        c.id,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.round_id, c.position_key, c.id) as n
      from (
        select
          d.id,
          r.id as round_id,
          r.created_at,
          d.position_key,
          case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
          case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
        cross join lateral (
          select dd.*
          from distances dd
          where dd.round_id = r.id
            and dd.disabled_at is null
        ) d
        cross join lateral (
          select coalesce(sum(s.score_int), 0) as total
          from shots s
          where p.needs_total
            and s.distance_id = d.id
            and s.disabled_at is null
        ) t
        where p_ids is null
          and (p_score_min is null or t.total >= p_score_min)
          and (p_score_max is null or t.total <= p_score_max)
          and (p_distance is null or coalesce(
            d.is_marked
            and d.distance = (p_distance->>'distance')::bigint
            and (p_distance->>'arrows_per_end' is null or d.arrows_per_end = (p_distance->>'arrows_per_end')::bigint)
            and (p_distance->>'target_face_id' is null or d.target_face_id = (p_distance->>'target_face_id')::uuid),
            false))
      ) c
    ),
    targets as (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
    ),
    items as (
      select
        t.n,
        jsonb_build_array(r.id, r.name, r.date, r.format, r.bow_type, jsonb_build_array(
          jsonb_build_array(d.n, d.is_marked, d.distance, d.arrows_per_end, d.total_ends, d.target_face_id, (
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int, s.shooter_number, n.name) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            left join (
              select ro.shooter_number, u.name
              from round_owners ro
              join users u on u.id = ro.user_id
              where ro.round_id = r.id
            ) n on n.shooter_number = s.shooter_number
            where s.distance_id = d.id
              and s.disabled_at is null
          ))
        )) as item
      from targets t
      join distances x on x.id = t.id
      cross join lateral (
        select r.* from rounds r
        where r.id = x.round_id
          and r.disabled_at is null
          and r.status = 'completed'
          and exists (
          select 1 from round_owners o
          where o.round_id = r.id
            and (o.user_id = auth.uid() or exists (
              select 1 from team_members mate
              join team_members mine on mine.team_id = mate.team_id
              where mate.user_id = o.user_id and mine.user_id = auth.uid()
            ))
        )
      ) r
      cross join lateral (
        select dd.*, row_number() over (order by dd.position_key, dd.id) as n
        from distances dd
        where dd.round_id = r.id
          and dd.disabled_at is null
      ) d
      where d.id = t.id
    )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(o.id order by o.n) from ordered o), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i.item order by i.n) from items i), '[]'::jsonb)
  );
$$;

commit;
