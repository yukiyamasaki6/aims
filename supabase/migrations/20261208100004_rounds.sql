-- ラウンド、距離、矢、所有者と、それぞれの変更の履歴。読める範囲と同期の書き込みのRPC。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 残るラウンドには所有者が1人以上いる。コミットの時点で検査する。
-- コミットの時点の実行者の行単位のアクセス制御を受けないよう、SECURITY DEFINERにする。
CREATE FUNCTION public.require_round_owner() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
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
    raise exception 'round_owner_required' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.require_round_owner() FROM PUBLIC, anon, authenticated;

-- ラウンド、距離、矢と、それぞれの変更の履歴。
-- 書き込みはRPCだけで行う。RPCは、対象の行(ラウンドか距離。矢はマスの属する距離)をロックしてから履歴へ追記する。
CREATE TABLE public.rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    format text NOT NULL,
    bow_type text NOT NULL,
    disabled_at timestamp with time zone,
    status text DEFAULT 'in_progress'::text NOT NULL,
    CONSTRAINT rounds_bow_type_check CHECK (bow_type IN ('recurve', 'compound', 'barebow')),
    CONSTRAINT rounds_format_check CHECK (format IN ('outdoor', 'indoor', 'field')),
    CONSTRAINT rounds_name_length CHECK (char_length(name) <= 50),
    CONSTRAINT rounds_status_check CHECK (status IN ('in_progress', 'completed')),
    CONSTRAINT rounds_pkey PRIMARY KEY (id)
);

CREATE CONSTRAINT TRIGGER require_rounds_owner AFTER INSERT ON public.rounds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_round_owner();

CREATE TRIGGER set_rounds_updated_at BEFORE UPDATE ON public.rounds FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.rounds ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.rounds TO authenticated;

CREATE TABLE public.distances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    distance bigint,
    total_ends bigint NOT NULL,
    arrows_per_end bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    target_face_id uuid NOT NULL,
    is_marked boolean DEFAULT true NOT NULL,
    position_key text NOT NULL COLLATE pg_catalog."C",
    disabled_at timestamp with time zone,
    CONSTRAINT distances_arrows_per_end_max CHECK (arrows_per_end <= 12),
    CONSTRAINT distances_arrows_per_end_positive CHECK (arrows_per_end >= 1),
    CONSTRAINT distances_distance_max CHECK ((distance IS NULL) OR (distance <= 100)),
    CONSTRAINT distances_distance_positive CHECK ((distance IS NULL) OR (distance >= 1)),
    CONSTRAINT distances_marked_requires_distance CHECK ((is_marked = false) OR (distance IS NOT NULL)),
    CONSTRAINT distances_total_ends_max CHECK (total_ends <= 60),
    CONSTRAINT distances_total_ends_positive CHECK (total_ends >= 1),
    CONSTRAINT distances_pkey PRIMARY KEY (id),
    CONSTRAINT distances_round_id_id_key UNIQUE (round_id, id),
    CONSTRAINT distances_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id) ON DELETE CASCADE,
    CONSTRAINT distances_target_face_id_fkey FOREIGN KEY (target_face_id) REFERENCES public.target_faces(id)
);

-- 履歴の参照を効率化する。
CREATE INDEX distances_round_id_idx ON public.distances USING btree (round_id);

CREATE TRIGGER set_distances_updated_at BEFORE UPDATE ON public.distances FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.distances ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.distances TO authenticated;

-- 矢。射手の番号は、事前の登録なしに自由に持つ。矢の距離は、同じラウンドの距離に限る((round_id, distance_id)の外部キー)。
CREATE TABLE public.shots (
    distance_id uuid NOT NULL,
    end_number bigint NOT NULL,
    score_str text NOT NULL,
    score_int bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    disabled_at timestamp with time zone,
    shot_number bigint NOT NULL,
    round_id uuid NOT NULL,
    -- 射手の番号は1〜4に制約され、integerで足りる。
    -- squawk-ignore prefer-bigint-over-int
    shooter_number integer NOT NULL,
    CONSTRAINT shots_shooter_number_range CHECK ((shooter_number >= 1) AND (shooter_number <= 4)),
    CONSTRAINT shots_shot_number_check CHECK (shot_number >= 1),
    CONSTRAINT shots_pkey PRIMARY KEY (distance_id, end_number, shot_number),
    CONSTRAINT shots_round_id_distance_id_fkey FOREIGN KEY (round_id, distance_id) REFERENCES public.distances(round_id, id) ON DELETE CASCADE
);

CREATE INDEX shots_round_id_shooter_number_idx ON public.shots USING btree (round_id, shooter_number);

CREATE TRIGGER set_shots_updated_at BEFORE UPDATE ON public.shots FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.shots ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.shots TO authenticated;

-- 変更の履歴(ラウンド、距離、矢)。履歴の順は自動の連番(seq)で持つ。seqは追記のときに振られるので、対象の行をロックしてから追記すると、同じ対象の履歴のseqは確定の順に並ぶ。
-- RPCが値を書く誤りを失敗にするため、generated alwaysにする(修復で元の値を戻すときだけoverriding system valueを書く)。
CREATE TABLE public.round_events (
    event_id uuid NOT NULL,
    round_id uuid NOT NULL,
    type text NOT NULL,
    author_id uuid NOT NULL,
    name text,
    date date,
    format text,
    bow_type text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    set_fields text[],
    status text,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    CONSTRAINT round_events_status_check CHECK (status IS NULL OR status IN ('in_progress', 'completed')),
    CONSTRAINT round_events_type_check CHECK (type IN ('CREATED', 'UPDATED', 'DISABLED')),
    CONSTRAINT round_events_pkey PRIMARY KEY (event_id),
    CONSTRAINT round_events_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id)
);

-- ラウンドごとの履歴の検索(purge_accountなど)。
CREATE INDEX round_events_round_id_idx ON public.round_events USING btree (round_id);

CREATE TRIGGER set_round_events_updated_at BEFORE UPDATE ON public.round_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.round_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.round_events TO authenticated;

CREATE TABLE public.distance_events (
    event_id uuid NOT NULL,
    round_id uuid NOT NULL,
    distance_id uuid NOT NULL,
    type text NOT NULL,
    author_id uuid NOT NULL,
    position_key text,
    distance bigint,
    is_marked boolean,
    total_ends bigint,
    arrows_per_end bigint,
    target_face_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    set_fields text[],
    seq bigint GENERATED ALWAYS AS IDENTITY,
    CONSTRAINT distance_events_type_check CHECK (type IN ('CREATED', 'UPDATED', 'DISABLED')),
    CONSTRAINT distance_events_pkey PRIMARY KEY (event_id),
    CONSTRAINT distance_events_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id)
);

CREATE TRIGGER set_distance_events_updated_at BEFORE UPDATE ON public.distance_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.distance_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.distance_events TO authenticated;

CREATE TABLE public.shot_events (
    event_id uuid NOT NULL,
    distance_id uuid NOT NULL,
    type text NOT NULL,
    author_id uuid NOT NULL,
    end_number bigint NOT NULL,
    score_str text,
    score_int bigint,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    shot_number bigint NOT NULL,
    set_fields text[],
    round_id uuid NOT NULL,
    -- 射手の番号は1〜4に制約され、integerで足りる。
    -- squawk-ignore prefer-bigint-over-int
    shooter_number integer NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    CONSTRAINT shot_events_shooter_number_range CHECK ((shooter_number >= 1) AND (shooter_number <= 4)),
    CONSTRAINT shot_events_shot_number_check CHECK (shot_number >= 1),
    CONSTRAINT shot_events_type_check CHECK (type IN ('RECORDED', 'CLEARED')),
    CONSTRAINT shot_events_pkey PRIMARY KEY (event_id),
    CONSTRAINT shot_events_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id),
    CONSTRAINT shot_events_round_id_distance_id_fkey FOREIGN KEY (round_id, distance_id) REFERENCES public.distances(round_id, id)
);

CREATE INDEX shot_events_round_id_shooter_number_idx ON public.shot_events USING btree (round_id, shooter_number);

CREATE TRIGGER set_shot_events_updated_at BEFORE UPDATE ON public.shot_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.shot_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.shot_events TO authenticated;

-- 所有者。行があることが所有者である。
-- 射手の番号は1〜4で、所有者が持つ(持たなくてもよい)。1つのラウンドで同じ番号を持てる所有者は1人である。
CREATE TABLE public.round_owners (
    round_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    -- 射手の番号は1〜4に制約され、integerで足りる。
    -- squawk-ignore prefer-bigint-over-int
    shooter_number integer,
    CONSTRAINT round_owners_shooter_number_range CHECK ((shooter_number >= 1) AND (shooter_number <= 4)),
    CONSTRAINT round_owners_user_not_deleted_user CHECK (user_id IS DISTINCT FROM '00000000-0000-4000-8000-000000000001'::uuid),
    CONSTRAINT round_owners_pkey PRIMARY KEY (round_id, user_id),
    CONSTRAINT round_owners_round_id_shooter_number_key UNIQUE (round_id, shooter_number),
    CONSTRAINT round_owners_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id) ON DELETE CASCADE,
    CONSTRAINT round_owners_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);

-- 履歴の所属検索を効率化する。
CREATE INDEX round_owners_user_id_idx ON public.round_owners USING btree (user_id);

CREATE CONSTRAINT TRIGGER require_round_owners_owner AFTER INSERT OR DELETE OR UPDATE ON public.round_owners DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.require_round_owner();

CREATE TRIGGER set_round_owners_updated_at BEFORE UPDATE ON public.round_owners FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.round_owners ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.round_owners TO authenticated;

-- 読める範囲。自分が所有者のラウンドと、所有者の誰かと自分が同じチームにいるラウンドを読める。
-- チームの仲間が所有者のラウンドは、APIに出さないスキーマのビューで引く。
CREATE SCHEMA private;

GRANT USAGE ON SCHEMA private TO authenticated;

CREATE VIEW private.team_rounds WITH (security_barrier='true') AS
 SELECT ro.round_id
   FROM ((public.team_members mine
     JOIN public.team_members mate ON ((mate.team_id = mine.team_id)))
     JOIN public.round_owners ro ON ((ro.user_id = mate.user_id)))
  WHERE (mine.user_id = auth.uid());

GRANT SELECT ON TABLE private.team_rounds TO authenticated;

-- 呼び出し元が所有者であるラウンドのID。認可ではなく、RLSを通さずに所有者の行を引くための関数である。
-- 所有者の行を呼び出し元の権限で読むと、RLSの判定が全行に評価され索引が使われない。
CREATE FUNCTION public.owned_round_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select ro.round_id
  from public.round_owners ro
  where ro.user_id = auth.uid()
$$;

REVOKE EXECUTE ON FUNCTION public.owned_round_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owned_round_ids() TO authenticated;

-- 自分のラウンドからの一括取得。
-- SET search_pathを付けない(付けるとインライン化されず、PostgRESTの条件が関数の結果に後からかかり、所有ラウンド全件にroundsのRLSの判定が走る)。名前はスキーマで修飾する。
CREATE FUNCTION public.owned_rounds(p_ids uuid[] DEFAULT NULL::uuid[]) RETURNS SETOF public.rounds
    LANGUAGE sql STABLE
    AS $$
  select r.*
  from public.owned_round_ids() o(id)
  join public.rounds r on r.id = o.id
  where p_ids is null or o.id = any (p_ids)
$$;

REVOKE EXECUTE ON FUNCTION public.owned_rounds(p_ids uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owned_rounds(p_ids uuid[]) TO authenticated;

-- 書き込みの認可。所有者は、本人の行があることである。
CREATE FUNCTION public.is_round_editor(target_round_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_round_editor(target_round_id uuid) FROM PUBLIC, anon, authenticated;

-- 距離の構成の上限の判定。呼ぶのはSECURITY DEFINERのRPCの中だけである。
CREATE FUNCTION public.distance_config_over_limit(p_distance numeric, p_total_ends numeric, p_arrows_per_end numeric) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  select coalesce(p_distance > 100, false)
    or coalesce(p_total_ends > 60, false)
    or coalesce(p_arrows_per_end > 12, false);
$$;

REVOKE EXECUTE ON FUNCTION public.distance_config_over_limit(p_distance numeric, p_total_ends numeric, p_arrows_per_end numeric) FROM PUBLIC, anon, authenticated;

-- 矢のマスと点数が、距離の構成と的に収まるか。
CREATE FUNCTION public.shot_fits(p_target_face_id uuid, p_total_ends bigint, p_arrows_per_end bigint, p_end bigint, p_shot_number bigint, p_score_str text, p_score_int bigint) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  select p_end between 1 and p_total_ends
    and p_shot_number between 1 and p_arrows_per_end
    and (
      (p_score_str = 'M' and p_score_int = 0)
      or exists (
        select 1
        from target_face_spots sp
        join target_face_rings r on r.spot_id = sp.id
        where sp.target_face_id = p_target_face_id
          and r.score_str = p_score_str
          and r.score_int = p_score_int
      )
    )
$$;

REVOKE EXECUTE ON FUNCTION public.shot_fits(p_target_face_id uuid, p_total_ends bigint, p_arrows_per_end bigint, p_end bigint, p_shot_number bigint, p_score_str text, p_score_int bigint) FROM PUBLIC, anon, authenticated;

-- 同期の書き込みのRPC(ここからclear_shotsまで)。操作のID(event_id)で再送を照合し、効いた操作は記録した結果を返す。
CREATE FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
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
begin
  perform 1 from users where id = auth.uid() for key share;

  -- 重複の判定（契約の検証より先。確定済みの作成の再送が、後から厳しくした検証で拒否されないため）
  select type, author_id into v_event_type, v_event_author
  from round_events where event_id = p_round_event_id;
  if found then
    if v_event_author <> auth.uid() then
      raise exception 'round_create_event_forbidden' using errcode = 'PT403';
    end if;
    if v_event_type <> 'CREATED' then
      raise exception 'round_event_id_taken' using errcode = 'PT422';
    end if;
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 契約の検証
  if p_id is null or p_name is null or p_date is null or p_format is null or p_bow_type is null
    or char_length(p_name) > 50 then
    raise exception 'round_argument_invalid' using errcode = 'PT422';
  end if;
  if p_format not in ('outdoor', 'indoor', 'field') then
    raise exception 'round_format_invalid' using errcode = 'PT422';
  end if;
  if p_bow_type not in ('recurve', 'compound', 'barebow') then
    raise exception 'round_bow_type_invalid' using errcode = 'PT422';
  end if;
  if p_distances is null or jsonb_typeof(p_distances) <> 'array' then
    raise exception 'distance_argument_invalid' using errcode = 'PT422';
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
      raise exception 'distance_argument_invalid' using errcode = 'PT422';
    end if;

    begin
      v_event_id := (v_distance ->> 'distance_event_id')::uuid;
      v_id := (v_distance ->> 'id')::uuid;
      v_target_face_id := (v_distance ->> 'target_face_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'distance_argument_invalid' using errcode = 'PT422';
    end;

    v_is_marked := (v_distance ->> 'is_marked')::boolean;
    v_distance_value := (v_distance ->> 'distance')::numeric;
    if (v_distance ->> 'total_ends')::numeric < 1
      or (v_distance ->> 'total_ends')::numeric <> trunc((v_distance ->> 'total_ends')::numeric)
      or (v_distance ->> 'arrows_per_end')::numeric < 1
      or (v_distance ->> 'arrows_per_end')::numeric <> trunc((v_distance ->> 'arrows_per_end')::numeric)
      or (v_distance_value is not null and (
        v_distance_value < 1 or v_distance_value <> trunc(v_distance_value)
      )) then
      raise exception 'distance_argument_invalid' using errcode = 'PT422';
    end if;
    if distance_config_over_limit(
      v_distance_value, (v_distance ->> 'total_ends')::numeric, (v_distance ->> 'arrows_per_end')::numeric
    ) then
      raise exception 'distance_limit_exceeded' using errcode = 'PT422';
    end if;
    if v_is_marked and v_distance_value is null then
      raise exception 'distance_marked_length_required' using errcode = 'PT422';
    end if;
    if p_format <> 'field' and not v_is_marked then
      raise exception 'distance_unmarked_format_invalid' using errcode = 'PT422';
    end if;
    if not exists (select 1 from target_faces where id = v_target_face_id) then
      raise exception 'target_face_missing' using errcode = 'PT422';
    end if;
    if v_id = any (v_ids) or v_event_id = any (v_event_ids) then
      raise exception 'distance_id_duplicated' using errcode = 'PT422';
    end if;
    v_ids := v_ids || v_id;
    v_event_ids := v_event_ids || v_event_id;
  end loop;

  -- 同じ作成の要求は並行しうる。冒頭の照合の後に同じ作成が確定していれば、作成済みの行を見つけたときに、拒否せず記録した結果を返す。
  if exists (select 1 from distances where id = any (v_ids))
    or exists (select 1 from distance_events where event_id = any (v_event_ids))
    or exists (select 1 from rounds where id = p_id) then
    perform 1 from round_events
    where event_id = p_round_event_id and type = 'CREATED' and author_id = auth.uid();
    if found then
      return jsonb_build_object('applied', true, 'reason', null::text);
    end if;
    if exists (select 1 from distances where id = any (v_ids)) then
      raise exception 'distance_id_taken' using errcode = 'PT422';
    end if;
    if exists (select 1 from distance_events where event_id = any (v_event_ids)) then
      raise exception 'distance_event_id_taken' using errcode = 'PT422';
    end if;
    raise exception 'round_id_taken' using errcode = 'PT422';
  end if;

  -- 記録。新しいラウンドと距離の行はロックしない。作成が確定するまで対象の行が無く、その対象へのほかの書き込みは走らない。
  insert into round_events (event_id, round_id, type, author_id, name, date, format, bow_type)
  values (p_round_event_id, v_round_id, 'CREATED', auth.uid(), p_name, p_date, p_format, p_bow_type)
  on conflict (event_id) do nothing;

  if not found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  insert into rounds (id, name, date, format, bow_type)
  values (v_round_id, p_name, p_date, p_format, p_bow_type);

  insert into round_owners (round_id, user_id, shooter_number)
  values (v_round_id, auth.uid(), 1);

  insert into round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (v_round_id, auth.uid(), auth.uid(), 'ADDED', 1);

  for v_distance in select * from jsonb_array_elements(p_distances)
  loop
    insert into distance_events (
      event_id, round_id, distance_id, type, author_id,
      position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
    )
    values (
      (v_distance ->> 'distance_event_id')::uuid, v_round_id, (v_distance ->> 'id')::uuid, 'CREATED', auth.uid(),
      v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint, (v_distance ->> 'is_marked')::boolean,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint, (v_distance ->> 'target_face_id')::uuid
    );

    insert into distances (
      id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked
    )
    values (
      (v_distance ->> 'id')::uuid, v_round_id, v_distance ->> 'position_key', (v_distance ->> 'distance')::bigint,
      (v_distance ->> 'total_ends')::bigint, (v_distance ->> 'arrows_per_end')::bigint,
      (v_distance ->> 'target_face_id')::uuid, (v_distance ->> 'is_marked')::boolean
    );
  end loop;

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_round(p_round_event_id uuid, p_id uuid, p_name text, p_date date, p_format text, p_bow_type text, p_distances jsonb) TO authenticated;

CREATE FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_format text;
  v_round_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- update_roundと競合する親行のロックを取ってからformatを読む。
  -- 新しい距離の行はロックしない。作成が確定するまで距離の行が無く、その距離へのほかの書き込みは走らない。
  select format, disabled_at into v_format, v_round_disabled_at
  from rounds
  where id = p_round_id
  for share;

  if v_format is null or not is_round_editor(p_round_id) then
    raise exception 'distance_create_forbidden' using errcode = 'PT403';
  end if;

  perform 1 from distance_events where event_id = p_distance_event_id;
  if found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 契約の検証
  if p_id is null or p_position_key is null or p_position_key = ''
    or p_total_ends is null or p_total_ends < 1
    or p_arrows_per_end is null or p_arrows_per_end < 1
    or p_target_face_id is null or p_is_marked is null
    or (p_distance is not null and p_distance < 1) then
    raise exception 'distance_argument_invalid' using errcode = 'PT422';
  end if;
  if distance_config_over_limit(p_distance, p_total_ends, p_arrows_per_end) then
    raise exception 'distance_limit_exceeded' using errcode = 'PT422';
  end if;
  if p_is_marked and p_distance is null then
    raise exception 'distance_marked_length_required' using errcode = 'PT422';
  end if;
  if not exists (select 1 from target_faces where id = p_target_face_id) then
    raise exception 'target_face_missing' using errcode = 'PT422';
  end if;
  -- 親のロックはFOR SHAREで、同じ操作の要求は並行する。上の照合の後に同じ操作が確定していれば、拒否せず記録した結果を返す。
  if exists (select 1 from distances where id = p_id) then
    perform 1 from distance_events where event_id = p_distance_event_id;
    if found then
      return jsonb_build_object('applied', true, 'reason', null::text);
    end if;
    raise exception 'distance_id_taken' using errcode = 'PT422';
  end if;

  -- 規則の判定
  if v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;
  if not p_is_marked and v_format <> 'field' then
    return jsonb_build_object('applied', false, 'reason', 'INVARIANT');
  end if;

  insert into distance_events (
    event_id, round_id, distance_id, type, author_id,
    position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
  )
  values (
    p_distance_event_id, p_round_id, p_id, 'CREATED', auth.uid(),
    p_position_key, p_distance, p_is_marked, p_total_ends, p_arrows_per_end, p_target_face_id
  )
  on conflict (event_id) do nothing;

  -- 同じ操作の要求が未確定なら上の追加は確定を待ち、確定した場合は追加せず、記録した結果を返す。
  if not found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  insert into distances (id, round_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked)
  values (p_id, p_round_id, p_position_key, p_distance, p_total_ends, p_arrows_per_end, p_target_face_id, p_is_marked);

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_distance(p_distance_event_id uuid, p_id uuid, p_round_id uuid, p_position_key text, p_distance bigint, p_total_ends bigint, p_arrows_per_end bigint, p_target_face_id uuid, p_is_marked boolean) TO authenticated;

CREATE FUNCTION public.update_round(p_round_event_id uuid, p_round_id uuid, p_changes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_disabled_at timestamptz;
  v_format text;
  v_set_fields text[];
  v_keys text[];
  v_applied text[] := '{}';
  v_rejected jsonb := '[]'::jsonb;
  v_name text;
  v_date date;
  v_new_format text;
  v_bow_type text;
  v_status text;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- 距離の追加・更新も同じ親行を先にロックする。formatとis_markedの組合せの判定を
  -- 同じ直列化境界に置き、別の編集者がUnmarked距離を追加・変更できないようにする。
  -- 履歴への追記はこのロックの後に行う(同じラウンドの履歴のseqを確定の順に並べるため)。
  select disabled_at, format into v_disabled_at, v_format
  from rounds
  where id = p_round_id
  for update;

  if not found or not is_round_editor(p_round_id) then
    raise exception 'round_update_forbidden' using errcode = 'PT403';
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
    where k not in ('name', 'date', 'format', 'bow_type', 'status')
  ) then
    raise exception 'round_changes_unknown_field' using errcode = 'PT422';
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

  if cardinality(v_applied) = 0 then
    return jsonb_build_object(
      'applied', false, 'applied_fields', '[]'::jsonb,
      'rejected_fields', v_rejected, 'reason', null::text
    );
  end if;

  insert into round_events (event_id, round_id, type, author_id, set_fields, name, date, format, bow_type, status)
  values (
    p_round_event_id, p_round_id, 'UPDATED', auth.uid(), v_applied,
    case when 'name' = any (v_applied) then v_name end,
    case when 'date' = any (v_applied) then v_date end,
    case when 'format' = any (v_applied) then v_new_format end,
    case when 'bow_type' = any (v_applied) then v_bow_type end,
    case when 'status' = any (v_applied) then v_status end
  );

  update rounds
  set
    name = case when 'name' = any (v_applied) then v_name else name end,
    date = case when 'date' = any (v_applied) then v_date else date end,
    format = case when 'format' = any (v_applied) then v_new_format else format end,
    bow_type = case when 'bow_type' = any (v_applied) then v_bow_type else bow_type end,
    status = case when 'status' = any (v_applied) then v_status else status end
  where id = p_round_id;

  return jsonb_build_object(
    'applied', true, 'applied_fields', to_jsonb(v_applied),
    'rejected_fields', v_rejected, 'reason', null::text
  );
end;
$_$;

REVOKE EXECUTE ON FUNCTION public.update_round(p_round_event_id uuid, p_round_id uuid, p_changes jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_round(p_round_event_id uuid, p_round_id uuid, p_changes jsonb) TO authenticated;

CREATE FUNCTION public.update_distance(p_distance_event_id uuid, p_distance_id uuid, p_changes jsonb) RETURNS jsonb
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
  v_set_fields text[];
  v_keys text[];
  v_applied text[] := '{}';
  v_rejected jsonb := '[]'::jsonb;
  v_new_distance bigint;
  v_new_is_marked boolean;
  v_new_total_ends bigint;
  v_new_arrows_per_end bigint;
  v_new_target_face_id uuid;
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
  select disabled_at, distance, is_marked, total_ends, arrows_per_end, target_face_id
    into v_distance_disabled_at, v_distance, v_is_marked, v_total_ends, v_arrows_per_end, v_target_face_id
  from distances
  where id = p_distance_id
  for update;

  if not is_round_editor(v_round_id) then
    raise exception 'distance_update_forbidden' using errcode = 'PT403';
  end if;

  select set_fields into v_set_fields
  from distance_events where event_id = p_distance_event_id;
  if found then
    -- 記録した項目を、差分のキー（構成の3項目はconfig）へ戻して返す。
    v_applied := array(
      select k from unnest(array['distance', 'is_marked', 'config']) k
      where k = any (v_set_fields) or (k = 'config' and v_set_fields && array['total_ends', 'arrows_per_end', 'target_face_id'])
    );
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
    raise exception 'distance_changes_invalid' using errcode = 'PT422';
  end if;
  if exists (
    select 1 from jsonb_object_keys(p_changes) k
    where k not in ('distance', 'is_marked', 'config')
  ) then
    raise exception 'distance_changes_unknown_field' using errcode = 'PT422';
  end if;
  if p_changes ? 'distance' and jsonb_typeof(p_changes -> 'distance') <> 'null' and (
    jsonb_typeof(p_changes -> 'distance') <> 'number' or (p_changes #>> '{distance}') !~ '^[1-9][0-9]{0,15}$'
  ) then
    raise exception 'distance_length_invalid' using errcode = 'PT422';
  end if;
  if p_changes ? 'distance' and distance_config_over_limit((p_changes #>> '{distance}')::numeric, null, null) then
    raise exception 'distance_limit_exceeded' using errcode = 'PT422';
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
      raise exception 'distance_config_value_invalid' using errcode = 'PT422';
    end if;
    if distance_config_over_limit(
      null, (p_changes #>> '{config,total_ends}')::numeric, (p_changes #>> '{config,arrows_per_end}')::numeric
    ) then
      raise exception 'distance_limit_exceeded' using errcode = 'PT422';
    end if;
    v_new_total_ends := (p_changes #>> '{config,total_ends}')::bigint;
    v_new_arrows_per_end := (p_changes #>> '{config,arrows_per_end}')::bigint;
    v_new_target_face_id := (p_changes #>> '{config,target_face_id}')::uuid;
    if not exists (select 1 from target_faces where id = v_new_target_face_id) then
      raise exception 'target_face_missing' using errcode = 'PT422';
    end if;
  end if;
  if (p_changes -> 'is_marked') = 'true'::jsonb and (p_changes -> 'distance') = 'null'::jsonb then
    raise exception 'distance_marked_change_length_required' using errcode = 'PT422';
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

  if p_changes ? 'config' then
    -- 射数/エンドの上限は、各矢が新しい範囲のマスにあることで守る(マスごとに1行)。
    if exists (
      select 1 from shots s
      where s.distance_id = p_distance_id
        and s.disabled_at is null
        and not shot_fits(v_new_target_face_id, v_new_total_ends, v_new_arrows_per_end, s.end_number, s.shot_number, s.score_str, s.score_int)
    ) then
      v_rejected := v_rejected || jsonb_build_object('field', 'config', 'reason', 'UNFIT');
    else
      v_applied := array_append(v_applied, 'config');
    end if;
  end if;

  if cardinality(v_applied) = 0 then
    return jsonb_build_object(
      'applied', false, 'applied_fields', '[]'::jsonb,
      'rejected_fields', v_rejected, 'reason', null::text
    );
  end if;

  insert into distance_events (
    event_id, round_id, distance_id, type, author_id, set_fields,
    position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id
  )
  select
    p_distance_event_id, v_round_id, p_distance_id, 'UPDATED', auth.uid(),
    array(
      select f from unnest(array['distance', 'is_marked', 'total_ends', 'arrows_per_end', 'target_face_id']) f
      where (f = 'distance' and 'distance' = any (v_applied))
        or (f = 'is_marked' and 'is_marked' = any (v_applied))
        or (f in ('total_ends', 'arrows_per_end', 'target_face_id') and 'config' = any (v_applied))
    ),
    position_key,
    case when 'distance' = any (v_applied) then v_distance end,
    case when 'is_marked' = any (v_applied) then v_is_marked end,
    case when 'config' = any (v_applied) then v_new_total_ends end,
    case when 'config' = any (v_applied) then v_new_arrows_per_end end,
    case when 'config' = any (v_applied) then v_new_target_face_id end
  from distances where id = p_distance_id;

  update distances
  set
    distance = case when 'distance' = any (v_applied) then v_distance else distance end,
    is_marked = case when 'is_marked' = any (v_applied) then v_is_marked else is_marked end,
    total_ends = case when 'config' = any (v_applied) then v_new_total_ends else total_ends end,
    arrows_per_end = case when 'config' = any (v_applied) then v_new_arrows_per_end else arrows_per_end end,
    target_face_id = case when 'config' = any (v_applied) then v_new_target_face_id else target_face_id end
  where id = p_distance_id;

  return jsonb_build_object(
    'applied', true, 'applied_fields', to_jsonb(v_applied),
    'rejected_fields', v_rejected, 'reason', null::text
  );
end;
$_$;

REVOKE EXECUTE ON FUNCTION public.update_distance(p_distance_event_id uuid, p_distance_id uuid, p_changes jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_distance(p_distance_event_id uuid, p_distance_id uuid, p_changes jsonb) TO authenticated;

CREATE FUNCTION public.disable_round(p_round_event_id uuid, p_round_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  -- 履歴への追記はこのロックの後に行う(同じラウンドの履歴のseqを確定の順に並べるため)。
  select disabled_at into v_disabled_at
  from rounds
  where id = p_round_id
  for update;

  -- 削除できるのは、所有者が自分1人のときの本人だけである。
  if not found
    or not is_round_editor(p_round_id)
    or (select count(*) from round_owners where round_id = p_round_id) <> 1 then
    raise exception 'round_disable_forbidden' using errcode = 'PT403';
  end if;

  perform 1 from round_events where event_id = p_round_event_id;
  if found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 削除済みのラウンドは書かない(削除の時刻を変えない)。
  if v_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;

  insert into round_events (event_id, round_id, type, author_id)
  values (p_round_event_id, p_round_id, 'DISABLED', auth.uid());

  update rounds
  set disabled_at = clock_timestamp()
  where id = p_round_id;

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.disable_round(p_round_event_id uuid, p_round_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_round(p_round_event_id uuid, p_round_id uuid) TO authenticated;

CREATE FUNCTION public.disable_distance(p_distance_event_id uuid, p_distance_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_round_id uuid;
  v_distance_disabled_at timestamptz;
  v_round_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  select round_id into v_round_id from distances where id = p_distance_id;

  if v_round_id is null then
    return jsonb_build_object('applied', false, 'reason', 'MISSING');
  end if;

  perform 1 from rounds where id = v_round_id for share;

  -- 履歴への追記はこのロックの後に行う(同じ距離の履歴のseqを確定の順に並べるため)。
  select disabled_at into v_distance_disabled_at
  from distances
  where id = p_distance_id
  for update;

  if not is_round_editor(v_round_id) then
    raise exception 'distance_disable_forbidden' using errcode = 'PT403';
  end if;

  perform 1 from distance_events where event_id = p_distance_event_id;
  if found then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  select disabled_at into v_round_disabled_at from rounds where id = v_round_id;
  if v_distance_disabled_at is not null or v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;

  insert into distance_events (event_id, round_id, distance_id, type, author_id)
  values (p_distance_event_id, v_round_id, p_distance_id, 'DISABLED', auth.uid());

  update distances
  set disabled_at = clock_timestamp()
  where id = p_distance_id;

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.disable_distance(p_distance_event_id uuid, p_distance_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disable_distance(p_distance_event_id uuid, p_distance_id uuid) TO authenticated;

-- 矢の記録。射手の番号は自由で、権限はラウンドの所有者であることだけで決まる。
CREATE FUNCTION public.record_shots(p_shots jsonb) RETURNS jsonb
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
  v_end bigint;
  v_shot_number bigint;
  v_score_str text;
  v_score_int bigint;
  v_shooter_value jsonb;
  v_shooter_numeric numeric;
  v_shooter_number integer;
  v_row_found boolean;
  v_applied text[];
  v_event_set_fields text[];
  v_results jsonb := '[]'::jsonb;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 契約の検証。マス(end_number、shot_number)の無い要素と旧い形(shot_id)の要素は拒否する。
  if p_shots is null or jsonb_typeof(p_shots) <> 'array' or jsonb_array_length(p_shots) > 100 then
    raise exception 'shot_record_list_invalid' using errcode = 'PT422';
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
      raise exception 'shot_record_item_invalid' using errcode = 'PT422';
    end if;
    -- 射手の番号は、型を確かめてから数値にし、範囲と整数性を確かめた値だけをintegerにする。
    v_shooter_value := v_shot -> 'shooter_number';
    if v_shooter_value is null or jsonb_typeof(v_shooter_value) <> 'number' then
      raise exception 'shooter_number_invalid' using errcode = 'PT422';
    end if;
    v_shooter_numeric := (v_shooter_value #>> '{}')::numeric;
    if v_shooter_numeric < 1 or v_shooter_numeric > 4 or v_shooter_numeric <> trunc(v_shooter_numeric) then
      raise exception 'shooter_number_invalid' using errcode = 'PT422';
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
      raise exception 'shot_record_forbidden' using errcode = 'PT403';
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
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'MISSING'
      );
      continue;
    end if;

    -- 効いた操作の再送は、記録した属性を効いた項目として返す。要素にあって記録に無い属性はREJECTEDとする。
    select set_fields into v_event_set_fields
    from shot_events where event_id = (v_shot ->> 'shot_event_id')::uuid;
    if found then
      v_applied := v_event_set_fields;
      v_results := v_results || jsonb_build_object(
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
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'DISABLED'
      );
      continue;
    end if;

    -- 現在の構成に収まらないマス・点数は効かせない。射数/エンドの上限は、この範囲の判定と主キーで守る。
    if not shot_fits(v_target_face_id, v_total_ends, v_arrows_per_end, v_end, v_shot_number, v_score_str, v_score_int) then
      v_results := v_results || jsonb_build_object(
        'applied', false, 'applied_fields', null::text[],
        'rejected_fields', '[]'::jsonb, 'reason', 'UNFIT'
      );
      continue;
    end if;

    v_row_found := exists (
      select 1 from shots
      where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number
    );
    v_applied := array['score', 'shooter_number'];

    insert into shot_events (
      event_id, round_id, distance_id, end_number, shot_number, type, author_id,
      shooter_number, score_str, score_int, set_fields
    )
    values (
      (v_shot ->> 'shot_event_id')::uuid, v_round_id, v_distance_id, v_end, v_shot_number, 'RECORDED', auth.uid(),
      v_shooter_number, v_score_str, v_score_int, v_applied
    );

    if v_row_found then
      update shots
      set
        score_str = v_score_str,
        score_int = v_score_int,
        shooter_number = v_shooter_number,
        disabled_at = null
      where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number;
    else
      insert into shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
      values (v_round_id, v_distance_id, v_end, v_shot_number, v_shooter_number, v_score_str, v_score_int);
    end if;

    v_results := v_results || jsonb_build_object(
      'applied', true, 'applied_fields', to_jsonb(v_applied),
      'rejected_fields', '[]'::jsonb, 'reason', null::text
    );
  end loop;

  return v_results;
end;
$_$;

REVOKE EXECUTE ON FUNCTION public.record_shots(p_shots jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_shots(p_shots jsonb) TO authenticated;

CREATE FUNCTION public.clear_shots(p_shots jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_shot jsonb;
  v_distance_id uuid;
  v_round_id uuid;
  v_round_disabled_at timestamptz;
  v_distance_disabled_at timestamptz;
  v_end bigint;
  v_shot_number bigint;
  v_row_disabled_at timestamptz;
  v_shooter_number integer;
  v_results jsonb := '[]'::jsonb;
  v_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  -- 契約の検証。マス(end_number、shot_number)の無い要素と旧い形(shot_id)の要素は拒否する。
  if p_shots is null or jsonb_typeof(p_shots) <> 'array' or jsonb_array_length(p_shots) > 100 then
    raise exception 'shot_clear_list_invalid' using errcode = 'PT422';
  end if;
  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    if jsonb_typeof(v_shot) <> 'object'
      or coalesce(jsonb_typeof(v_shot -> 'distance_id'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'shot_event_id'), '') <> 'string'
      or coalesce(jsonb_typeof(v_shot -> 'end_number'), '') <> 'number'
      or coalesce(jsonb_typeof(v_shot -> 'shot_number'), '') <> 'number'
      or coalesce((v_shot ->> 'distance_id') !~ v_uuid_re, true)
      or coalesce((v_shot ->> 'shot_event_id') !~ v_uuid_re, true)
      or coalesce((v_shot #>> '{end_number}') !~ '^[1-9][0-9]{0,15}$', true)
      or coalesce((v_shot #>> '{shot_number}') !~ '^[1-9][0-9]{0,15}$', true) then
      raise exception 'shot_clear_item_invalid' using errcode = 'PT422';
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

  -- 得点の記録・取消と距離構成の変更を、distanceの行ロックで同じ直列化境界に置く。ロックはID順に取る。
  -- 履歴への追記はこのロックの後に行う(同じマスの履歴のseqを確定の順に並べるため)。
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
      raise exception 'shot_clear_forbidden' using errcode = 'PT403';
    end if;
  end loop;

  for v_shot in select * from jsonb_array_elements(p_shots)
  loop
    v_distance_id := (v_shot ->> 'distance_id')::uuid;
    v_end := (v_shot ->> 'end_number')::bigint;
    v_shot_number := (v_shot ->> 'shot_number')::bigint;

    select d.round_id, d.disabled_at, r.disabled_at
      into v_round_id, v_distance_disabled_at, v_round_disabled_at
    from distances d
    join rounds r on r.id = d.round_id
    where d.id = v_distance_id;

    if not found then
      v_results := v_results || jsonb_build_object('applied', false, 'reason', 'MISSING');
      continue;
    end if;

    perform 1 from shot_events where event_id = (v_shot ->> 'shot_event_id')::uuid;
    if found then
      v_results := v_results || jsonb_build_object('applied', true, 'reason', null::text);
      continue;
    end if;

    if v_round_disabled_at is not null or v_distance_disabled_at is not null then
      v_results := v_results || jsonb_build_object('applied', false, 'reason', 'DISABLED');
      continue;
    end if;

    select disabled_at, shooter_number into v_row_disabled_at, v_shooter_number from shots
    where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number;
    if not found then
      v_results := v_results || jsonb_build_object('applied', false, 'reason', 'MISSING');
      continue;
    end if;

    -- 消えているマスを別の操作IDで消す要求は、書かずに効かない結果で返す(履歴に同じ消去を並べない)。
    if v_row_disabled_at is not null then
      v_results := v_results || jsonb_build_object('applied', false, 'reason', 'DISABLED');
      continue;
    end if;

    insert into shot_events (
      event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number
    )
    values (
      (v_shot ->> 'shot_event_id')::uuid, v_round_id, v_distance_id, v_end, v_shot_number, 'CLEARED', auth.uid(),
      v_shooter_number
    );

    update shots
    set disabled_at = clock_timestamp()
    where distance_id = v_distance_id and end_number = v_end and shot_number = v_shot_number;

    v_results := v_results || jsonb_build_object('applied', true, 'reason', null::text);
  end loop;

  return v_results;
end;
$_$;

REVOKE EXECUTE ON FUNCTION public.clear_shots(p_shots jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_shots(p_shots jsonb) TO authenticated;

CREATE POLICY select_if_readable ON public.rounds FOR SELECT TO authenticated
    USING (
        id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = rounds.id)
    );

CREATE POLICY select_if_readable ON public.distances FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = distances.round_id)
    );

CREATE POLICY select_if_readable ON public.shots FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = shots.round_id)
    );

CREATE POLICY select_if_readable ON public.round_events FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = round_events.round_id)
    );

CREATE POLICY select_if_readable ON public.distance_events FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = distance_events.round_id)
    );

CREATE POLICY select_if_readable ON public.shot_events FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = shot_events.round_id)
    );

CREATE POLICY select_if_readable ON public.round_owners FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = round_owners.round_id)
    );

commit;
