-- 記録のデータが無く旧版との互換も持たないため、行の検査と主キーの作成の待ち、表の名前の変更、列の削除、NOT NULLの追加を許す。射手の番号の型はintegerである。
-- squawk-ignore-file constraint-missing-not-valid, adding-foreign-key-constraint, adding-not-nullable-field, adding-serial-primary-key-field, ban-drop-column, prefer-bigint-over-int, renaming-table
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 射手。番号で区別し、利用者に紐づかない射手は利用者を持たない。
CREATE TABLE "public"."round_shooters" (
    "round_id" uuid NOT NULL,
    "shooter_number" integer NOT NULL,
    "user_id" uuid,
    "revision" bigint DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "round_shooters_pkey" PRIMARY KEY ("round_id", "shooter_number"),
    CONSTRAINT "round_shooters_shooter_number_positive" CHECK ("shooter_number" > 0),
    CONSTRAINT "round_shooters_revision_positive" CHECK ("revision" >= 1),
    CONSTRAINT "round_shooters_round_id_fkey" FOREIGN KEY ("round_id") REFERENCES "public"."rounds"("id") ON DELETE CASCADE
);

ALTER TABLE "public"."round_shooters" OWNER TO "postgres";

-- 矢と矢の変更履歴の射手は、射手の表を指す。
ALTER TABLE "public"."shots" DROP CONSTRAINT "shots_round_id_shooter_number_fkey";
ALTER TABLE "public"."shots"
    ADD CONSTRAINT "shots_round_id_shooter_number_fkey" FOREIGN KEY ("round_id", "shooter_number")
        REFERENCES "public"."round_shooters"("round_id", "shooter_number");

ALTER TABLE "public"."shot_events" DROP CONSTRAINT "shot_events_round_id_shooter_number_fkey";
ALTER TABLE "public"."shot_events"
    ADD CONSTRAINT "shot_events_round_id_shooter_number_fkey" FOREIGN KEY ("round_id", "shooter_number")
        REFERENCES "public"."round_shooters"("round_id", "shooter_number");

-- 所有者。行があることが所有者である。
DROP TRIGGER "keep_round_users_shooter_number" ON "public"."round_users";

ALTER TABLE "public"."round_users"
    DROP CONSTRAINT "round_users_role_check",
    DROP CONSTRAINT "round_users_owner_has_number",
    DROP CONSTRAINT "round_users_shooter_number_positive",
    DROP CONSTRAINT "round_users_role_has_user",
    DROP CONSTRAINT "round_users_user_has_role",
    DROP CONSTRAINT "round_users_unlinked_is_shooter",
    DROP CONSTRAINT "round_users_numbered_user_is_owner",
    DROP CONSTRAINT "round_users_round_id_shooter_number_key";

ALTER TABLE "public"."round_users" DROP COLUMN "role";
ALTER TABLE "public"."round_users" DROP COLUMN "shooter_number";
ALTER TABLE "public"."round_users" ALTER COLUMN "user_id" SET NOT NULL;

-- 表の名前を所有者にし、(round_id, user_id)を主キーにする。
ALTER TABLE "public"."round_users" RENAME TO "round_owners";
ALTER TABLE "public"."round_owners" DROP COLUMN "id";
ALTER TABLE "public"."round_owners"
    DROP CONSTRAINT "round_users_round_id_user_id_key",
    ADD CONSTRAINT "round_owners_pkey" PRIMARY KEY ("round_id", "user_id");
ALTER TABLE "public"."round_owners" RENAME CONSTRAINT "round_users_round_id_fkey" TO "round_owners_round_id_fkey";
ALTER TABLE "public"."round_owners" RENAME CONSTRAINT "round_users_user_id_fkey" TO "round_owners_user_id_fkey";
ALTER TABLE "public"."round_owners"
    RENAME CONSTRAINT "round_users_user_not_deleted_user" TO "round_owners_user_not_deleted_user";
ALTER INDEX "public"."round_users_user_id_idx" RENAME TO "round_owners_user_id_idx";
ALTER TRIGGER "set_round_users_updated_at" ON "public"."round_owners" RENAME TO "set_round_owners_updated_at";
-- 遅延制約トリガーは、制約の名前もそろえるため作り直す。
DROP TRIGGER "require_round_users_owner" ON "public"."round_owners";
CREATE CONSTRAINT TRIGGER "require_round_owners_owner" AFTER INSERT OR UPDATE OR DELETE ON "public"."round_owners"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."require_round_owner"();

-- 番号に結び付く利用者はそのラウンドの所有者で、1人が結び付く番号は1つである。紐づけを外すまで、所有者の行は削除できない。
ALTER TABLE "public"."round_shooters" ADD CONSTRAINT "round_shooters_round_id_user_id_key" UNIQUE ("round_id", "user_id");
ALTER TABLE "public"."round_shooters"
    ADD CONSTRAINT "round_shooters_round_id_user_id_fkey" FOREIGN KEY ("round_id", "user_id")
        REFERENCES "public"."round_owners"("round_id", "user_id");
CREATE INDEX "round_shooters_user_id_idx" ON "public"."round_shooters" USING "btree" ("user_id");

CREATE TRIGGER "keep_round_shooters_shooter_number" BEFORE UPDATE ON "public"."round_shooters"
    FOR EACH ROW EXECUTE FUNCTION "public"."keep_shooter_number"();
CREATE TRIGGER "set_round_shooters_updated_at" BEFORE UPDATE ON "public"."round_shooters"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

ALTER TABLE "public"."round_shooters" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_if_member" ON "public"."round_shooters" FOR SELECT TO "authenticated"
    USING ("public"."is_round_member"("round_id"));
GRANT SELECT ON TABLE "public"."round_shooters" TO "authenticated";
-- Supabaseの既定権限から、不要な権限を除く。
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."round_shooters" FROM "service_role";

-- 射手の変更履歴。射手の行の作成と利用者の変更を、効いた後の値で記録する。版は番号ごとに進む。
CREATE TABLE "public"."round_shooter_events" (
    "event_id" uuid NOT NULL,
    "round_id" uuid NOT NULL,
    "shooter_number" integer NOT NULL,
    "type" text NOT NULL,
    "user_id" uuid,
    "author_id" uuid NOT NULL,
    "revision" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT "round_shooter_events_pkey" PRIMARY KEY ("event_id"),
    CONSTRAINT "round_shooter_events_type_check" CHECK ("type" IN ('CREATED', 'UPDATED')),
    CONSTRAINT "round_shooter_events_revision_positive" CHECK ("revision" >= 1),
    CONSTRAINT "round_shooter_events_round_id_shooter_number_revision_key" UNIQUE ("round_id", "shooter_number", "revision"),
    CONSTRAINT "round_shooter_events_round_id_shooter_number_fkey" FOREIGN KEY ("round_id", "shooter_number")
        REFERENCES "public"."round_shooters"("round_id", "shooter_number"),
    CONSTRAINT "round_shooter_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id"),
    CONSTRAINT "round_shooter_events_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id")
);

ALTER TABLE "public"."round_shooter_events" OWNER TO "postgres";

CREATE TRIGGER "set_round_shooter_events_updated_at" BEFORE UPDATE ON "public"."round_shooter_events"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

ALTER TABLE "public"."round_shooter_events" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_if_member" ON "public"."round_shooter_events" FOR SELECT TO "authenticated"
    USING ("public"."is_round_member"("round_id"));
GRANT SELECT ON TABLE "public"."round_shooter_events" TO "authenticated";
-- Supabaseの既定権限から、不要な権限を除く。
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."round_shooter_events" FROM "service_role";

-- 残るラウンドには所有者が1人以上いる。コミットの時点で検査する。
CREATE OR REPLACE FUNCTION "public"."require_round_owner"() RETURNS trigger
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_round_ids uuid[];
begin
  if tg_table_name = 'rounds' then
    v_round_ids := array[new.id];
  elsif tg_op = 'INSERT' then
    v_round_ids := array[new.round_id];
  elsif tg_op = 'DELETE' then
    v_round_ids := array[old.round_id];
  else
    v_round_ids := array[old.round_id, new.round_id];
  end if;

  -- 同じトランザクションで物理削除したラウンドは、roundsに行が無いため対象にならない。
  if exists (
    select 1 from public.rounds r
    where r.id = any (v_round_ids)
      and not exists (select 1 from public.round_owners ru where ru.round_id = r.id)
  ) then
    raise exception 'ラウンドには所有者が1人以上必要です。' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

-- 認可と閲覧。所有者は、本人の行があることである。
CREATE OR REPLACE FUNCTION "public"."is_round_editor"("target_round_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION "public"."is_round_member"("target_round_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION "public"."member_round_ids"() RETURNS SETOF "uuid"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT ru.round_id
  FROM public.round_owners ru
  WHERE ru.user_id = auth.uid();
$$;

-- 履歴の対象のラウンドは、呼び出し元の所有者の行から引く。
CREATE OR REPLACE FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb") RETURNS SETOF "public"."rounds"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    AS $$
  select r.*
  from public.round_owners ru
  join public.rounds r on r.id = ru.round_id
  where ru.user_id = auth.uid()
    and r.disabled_at is null
    and r.status = 'completed'
    and (p_format is null or r.format = p_format)
    and (p_bow_type is null or r.bow_type = p_bow_type)
    and (p_date_from is null or r.date >= p_date_from)
    and (p_date_to is null or r.date <= p_date_to)
    and (p_distances is null or coalesce((
      select count(*) = jsonb_array_length(p_distances)
        and bool_and(coalesce(
          d.is_marked
          and d.distance = (c.value->>'distance')::bigint
          and (c.value->>'arrows_per_end' is null or d.arrows_per_end = (c.value->>'arrows_per_end')::bigint)
          and (c.value->>'target_face_id' is null or d.target_face_id = (c.value->>'target_face_id')::uuid),
          false))
      from (
        select dd.*, row_number() over (order by dd.position_key, dd.id) as n
        from public.distances dd
        where dd.round_id = r.id
          and dd.disabled_at is null
      ) d
      left join jsonb_array_elements(p_distances) with ordinality as c(value, n) on c.n = d.n
    ), false));
$$;

-- 書き込み。操作者の利用者の行、ラウンド、距離の順にロックし、同じ種類の複数の行はID順にする。
DROP FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb");

CREATE FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb", "p_shooter_event_id" "uuid") RETURNS "jsonb"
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
    or p_shooter_event_id is null or char_length(p_name) > 50 then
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
  if exists (select 1 from round_shooter_events where event_id = p_shooter_event_id) then
    raise exception '既に使われている射手のイベントIDです。' using errcode = 'PT422';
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

  insert into round_owners (round_id, user_id)
  values (v_round_id, auth.uid());

  insert into round_shooters (round_id, shooter_number, user_id)
  values (v_round_id, 1, auth.uid());

  insert into round_shooter_events (event_id, round_id, shooter_number, type, user_id, author_id, revision)
  values (p_shooter_event_id, v_round_id, 1, 'CREATED', auth.uid(), auth.uid(), 1);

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

ALTER FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb", "p_shooter_event_id" "uuid") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb", "p_shooter_event_id" "uuid") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."create_round"("p_round_event_id" "uuid", "p_id" "uuid", "p_name" "text", "p_date" "date", "p_format" "text", "p_bow_type" "text", "p_distances" "jsonb", "p_shooter_event_id" "uuid") TO "authenticated";

CREATE OR REPLACE FUNCTION "public"."disable_round"("p_round_event_id" "uuid", "p_round_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_revision bigint;
  v_disabled_at timestamptz;
  v_event_revision bigint;
begin
  perform 1 from users where id = auth.uid() for key share;

  select revision, disabled_at into v_revision, v_disabled_at
  from rounds
  where id = p_round_id
  for update;

  -- 削除できるのは、所有者が自分1人のときの本人だけである。
  if v_revision is null
    or not is_round_editor(p_round_id)
    or (select count(*) from round_owners where round_id = p_round_id) <> 1 then
    raise exception 'このラウンドを削除する権限がありません。' using errcode = 'PT403';
  end if;

  select revision into v_event_revision from round_events where event_id = p_round_event_id;
  if found then
    return jsonb_build_object('revision', v_event_revision, 'applied', true, 'reason', null::text);
  end if;

  -- 削除済みのラウンドは書かない(revisionも削除の時刻も変えない)。
  if v_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;

  insert into round_events (event_id, round_id, type, author_id, revision)
  values (p_round_event_id, p_round_id, 'DISABLED', auth.uid(), v_revision + 1);

  update rounds
  set disabled_at = clock_timestamp(), revision = v_revision + 1
  where id = p_round_id;

  return jsonb_build_object('revision', v_revision + 1, 'applied', true, 'reason', null::text);
end;
$$;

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
    if v_shooter_numeric < 1 or v_shooter_numeric > 2147483647 or v_shooter_numeric <> trunc(v_shooter_numeric) then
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

    -- 射手の指定は誰の矢にするかを選ぶだけで、権限は上のis_round_editor()で判定済みである。
    if not exists (
      select 1 from round_shooters rs
      where rs.round_id = v_round_id and rs.shooter_number = v_shooter_number
    ) then
      raise exception '指定された射手はこのラウンドの射手ではありません。' using errcode = 'PT403';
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

-- 射手の追加。番号が無ければ利用者に紐づかない射手を足して記録し、あれば何も変えない。番号の省略は本体で拒否する。
DROP FUNCTION "public"."add_round_shooter"("p_round_id" "uuid", "p_shooter_number" "jsonb");

CREATE FUNCTION "public"."add_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb" DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_shooter_numeric numeric;
  v_shooter_number integer;
  v_round_disabled_at timestamptz;
begin
  if p_event_id is null then
    raise exception '射手の追加の指定が不正です。' using errcode = 'PT422';
  end if;
  -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをintegerにする。
  if p_shooter_number is null or jsonb_typeof(p_shooter_number) <> 'number' then
    raise exception '射手の番号が不正です。' using errcode = 'PT422';
  end if;
  v_shooter_numeric := (p_shooter_number #>> '{}')::numeric;
  if v_shooter_numeric < 1 or v_shooter_numeric > 2147483647 or v_shooter_numeric <> trunc(v_shooter_numeric) then
    raise exception '射手の番号が不正です。' using errcode = 'PT422';
  end if;
  v_shooter_number := v_shooter_numeric::integer;

  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_round_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドに射手を追加する権限がありません。' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;

  insert into round_shooters (round_id, shooter_number)
  values (p_round_id, v_shooter_number)
  on conflict (round_id, shooter_number) do nothing;
  if found then
    insert into round_shooter_events (event_id, round_id, shooter_number, type, author_id, revision)
    values (p_event_id, p_round_id, v_shooter_number, 'CREATED', auth.uid(), 1);
  end if;

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."add_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."add_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."add_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb") TO "authenticated";

-- ラウンドから外れる。番号を持てば、外して記録してから所有者の行を削除する。ほかに所有者がいなければ、所有者の検査が拒否する。
CREATE FUNCTION "public"."leave_round"("p_event_id" "uuid", "p_round_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_shooter_number integer;
  v_revision bigint;
begin
  if p_event_id is null then
    raise exception 'ラウンドから外れる指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from users where id = auth.uid() for key share;

  perform 1 from rounds where id = p_round_id for update;
  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;

  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドから外れる権限がありません。' using errcode = 'PT403';
  end if;

  update round_shooters set user_id = null, revision = revision + 1
  where round_id = p_round_id and user_id = auth.uid()
  returning shooter_number, revision into v_shooter_number, v_revision;
  if found then
    insert into round_shooter_events (event_id, round_id, shooter_number, type, author_id, revision)
    values (p_event_id, p_round_id, v_shooter_number, 'UPDATED', auth.uid(), v_revision);
  end if;

  delete from round_owners where round_id = p_round_id and user_id = auth.uid();

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."leave_round"("p_event_id" "uuid", "p_round_id" "uuid") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."leave_round"("p_event_id" "uuid", "p_round_id" "uuid") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."leave_round"("p_event_id" "uuid", "p_round_id" "uuid") TO "authenticated";

-- 番号の割り当て。効いた操作は、番号の版を進めて専用の変更履歴に記録する。番号と相手の省略は本体で拒否する。
CREATE FUNCTION "public"."assign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb" DEFAULT NULL, "p_user_id" "uuid" DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_shooter_numeric numeric;
  v_shooter_number integer;
  v_disabled_at timestamptz;
  v_event_revision bigint;
  v_revision bigint;
begin
  if p_event_id is null or p_round_id is null or p_user_id is null then
    raise exception '番号の割り当ての指定が不正です。' using errcode = 'PT422';
  end if;
  -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをintegerにする。
  if p_shooter_number is null or jsonb_typeof(p_shooter_number) <> 'number' then
    raise exception '射手の番号が不正です。' using errcode = 'PT422';
  end if;
  v_shooter_numeric := (p_shooter_number #>> '{}')::numeric;
  if v_shooter_numeric < 1 or v_shooter_numeric > 2147483647 or v_shooter_numeric <> trunc(v_shooter_numeric) then
    raise exception '射手の番号が不正です。' using errcode = 'PT422';
  end if;
  v_shooter_number := v_shooter_numeric::integer;

  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドの番号を割り当てる権限がありません。' using errcode = 'PT403';
  end if;

  select revision into v_event_revision from round_shooter_events where event_id = p_event_id;
  if found then
    return jsonb_build_object('revision', v_event_revision, 'applied', true, 'reason', null::text);
  end if;

  if v_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;
  if not exists (select 1 from round_owners where round_id = p_round_id and user_id = p_user_id) then
    raise exception '番号に割り当てられるのは、このラウンドの所有者だけです。' using errcode = 'PT403';
  end if;
  -- 番号を持つ所有者の割り当ては、同じ番号でも効かない。
  if exists (select 1 from round_shooters where round_id = p_round_id and user_id = p_user_id) then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'INVARIANT');
  end if;

  insert into round_shooters (round_id, shooter_number, user_id)
  values (p_round_id, v_shooter_number, p_user_id)
  on conflict (round_id, shooter_number)
    do update set user_id = excluded.user_id, revision = round_shooters.revision + 1
  returning revision into v_revision;

  -- 版が1の行は、この割り当てで作った行である。
  insert into round_shooter_events (event_id, round_id, shooter_number, type, user_id, author_id, revision)
  values (
    p_event_id, p_round_id, v_shooter_number, case when v_revision = 1 then 'CREATED' else 'UPDATED' end,
    p_user_id, auth.uid(), v_revision
  );

  return jsonb_build_object('revision', v_revision, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."assign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb", "p_user_id" "uuid") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."assign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb", "p_user_id" "uuid") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."assign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_shooter_number" "jsonb", "p_user_id" "uuid") TO "authenticated";

-- 番号の割り当てを外す。外す相手は利用者で指し、相手の省略は本体で拒否する。
CREATE FUNCTION "public"."unassign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_user_id" "uuid" DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_shooter_number integer;
  v_disabled_at timestamptz;
  v_event_revision bigint;
  v_revision bigint;
begin
  if p_event_id is null or p_round_id is null or p_user_id is null then
    raise exception '番号の割り当てを外す指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'このラウンドの番号の割り当てを外す権限がありません。' using errcode = 'PT403';
  end if;

  select revision into v_event_revision from round_shooter_events where event_id = p_event_id;
  if found then
    return jsonb_build_object('revision', v_event_revision, 'applied', true, 'reason', null::text);
  end if;

  if v_disabled_at is not null then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'DISABLED');
  end if;

  update round_shooters set user_id = null, revision = revision + 1
  where round_id = p_round_id and user_id = p_user_id
  returning shooter_number, revision into v_shooter_number, v_revision;
  if not found then
    return jsonb_build_object('revision', null::bigint, 'applied', false, 'reason', 'INVARIANT');
  end if;

  insert into round_shooter_events (event_id, round_id, shooter_number, type, author_id, revision)
  values (p_event_id, p_round_id, v_shooter_number, 'UPDATED', auth.uid(), v_revision);

  return jsonb_build_object('revision', v_revision, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."unassign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."unassign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_user_id" "uuid") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."unassign_round_shooter"("p_event_id" "uuid", "p_round_id" "uuid", "p_user_id" "uuid") TO "authenticated";

-- 番号の紐づけは所有者の行を削除する操作が外すため、匿名化の関数は持たない。
DROP FUNCTION "public"."anonymize_round_shooter"("p_round_id" "uuid", "p_user_id" "uuid");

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

  -- 利用者、ラウンド(ID順)の順にロックし、同時の削除で所有者のいないラウンドを残さない。
  perform 1 from public.users where id = target_user_id for update;

  select coalesce(array_agg(related.round_id), '{}')
  into v_round_ids
  from (
    select ru.round_id from public.round_owners ru where ru.user_id = target_user_id
    union
    select e.round_id from public.round_events e where e.author_id = target_user_id
    union
    select e.round_id from public.round_shooter_events e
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
  delete from public.round_shooter_events where round_id = any (v_deleted_round_ids);
  delete from public.rounds where id = any (v_deleted_round_ids);

  -- 残るラウンドの本人の番号は、外して記録してから、所有者の行を削除する。端末から送られない記録のため、IDはここで作る。
  with unlinked as (
    update public.round_shooters set user_id = null, revision = revision + 1
    where user_id = target_user_id
    returning round_id, shooter_number, revision
  )
  insert into public.round_shooter_events (event_id, round_id, shooter_number, type, author_id, revision)
  select gen_random_uuid(), u.round_id, u.shooter_number, 'UPDATED', v_deleted_user, u.revision
  from unlinked u;

  delete from public.round_owners where user_id = target_user_id;

  update public.shot_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.distance_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_shooter_events set author_id = v_deleted_user where author_id = target_user_id;
  update public.round_shooter_events set user_id = v_deleted_user where user_id = target_user_id;

  delete from auth.users where id = target_user_id;
end;
$$;

commit;
