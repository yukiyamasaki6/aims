-- 記録のデータが無く旧版との互換も持たないため、行の検査の待ちを許す。
-- squawk-ignore-file constraint-missing-not-valid
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 招待コードの暗号学的乱数を作る。
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";

-- 利用者の名前。NULLは決めていないことで、決めた名前は空にもNULLにも戻せない。
ALTER TABLE "public"."users" ADD CONSTRAINT "users_name_not_empty" CHECK ("name" <> '');

CREATE FUNCTION "public"."keep_user_name"() RETURNS trigger
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  if old.name is not null and new.name is null then
    raise exception '決めた名前は消せません。' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

ALTER FUNCTION "public"."keep_user_name"() OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."keep_user_name"() FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER "keep_user_name" BEFORE UPDATE ON "public"."users"
    FOR EACH ROW EXECUTE FUNCTION "public"."keep_user_name"();

-- 名前は誰のものも読める。読める列はidとnameだけである。
DROP POLICY "select_own" ON "public"."users";
CREATE POLICY "select_all_authenticated" ON "public"."users" FOR SELECT TO "authenticated" USING (true);
REVOKE SELECT ON TABLE "public"."users" FROM "authenticated";
GRANT SELECT ("id", "name") ON TABLE "public"."users" TO "authenticated";

-- チーム、所属、招待コード。招待コードは読める人が違うため別の表にし、チームごとに0か1行である。
CREATE TABLE "public"."teams" (
    "id" uuid DEFAULT gen_random_uuid() NOT NULL,
    "name" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "teams_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "teams_name_not_empty" CHECK ("name" <> '')
);

CREATE TABLE "public"."team_members" (
    "team_id" uuid NOT NULL,
    "user_id" uuid NOT NULL,
    "role" text DEFAULT 'member' NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "team_members_pkey" PRIMARY KEY ("team_id", "user_id"),
    CONSTRAINT "team_members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE,
    CONSTRAINT "team_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id"),
    CONSTRAINT "team_members_role_check" CHECK ("role" IN ('owner', 'member')),
    CONSTRAINT "team_members_user_not_deleted_user" CHECK ("user_id" <> '00000000-0000-4000-8000-000000000001'::uuid)
);

CREATE INDEX "team_members_user_id_idx" ON "public"."team_members" USING "btree" ("user_id");

CREATE TABLE "public"."team_invites" (
    "team_id" uuid NOT NULL,
    "code" text NOT NULL,
    "created_at" timestamp with time zone DEFAULT now() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "team_invites_pkey" PRIMARY KEY ("team_id"),
    CONSTRAINT "team_invites_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE CASCADE,
    CONSTRAINT "team_invites_code_key" UNIQUE ("code")
);

ALTER TABLE "public"."teams" OWNER TO "postgres";
ALTER TABLE "public"."team_members" OWNER TO "postgres";
ALTER TABLE "public"."team_invites" OWNER TO "postgres";

CREATE TRIGGER "set_teams_updated_at" BEFORE UPDATE ON "public"."teams"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();
CREATE TRIGGER "set_team_members_updated_at" BEFORE UPDATE ON "public"."team_members"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();
CREATE TRIGGER "set_team_invites_updated_at" BEFORE UPDATE ON "public"."team_invites"
    FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();

-- 残るチームには所有者が1人以上いる。所属の更新と削除の直後に検査する。
CREATE FUNCTION "public"."require_team_owner"() RETURNS trigger
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  -- 削除したチームは、teamsに行が無いため対象にならない。
  if exists (
    select 1 from public.teams t
    where t.id = old.team_id
      and not exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.role = 'owner')
  ) then
    raise exception 'チームには所有者が1人以上必要です。' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

ALTER FUNCTION "public"."require_team_owner"() OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."require_team_owner"() FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER "require_team_owner" AFTER UPDATE OR DELETE ON "public"."team_members"
    FOR EACH ROW EXECUTE FUNCTION "public"."require_team_owner"();

-- チームの情報の閲覧。
CREATE FUNCTION "public"."is_team_member"("target_team_id" uuid) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id and tm.user_id = auth.uid()
  );
$$;

CREATE FUNCTION "public"."is_team_owner"("target_team_id" uuid) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id and tm.user_id = auth.uid() and tm.role = 'owner'
  );
$$;

ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."team_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."team_invites" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "select_if_member" ON "public"."teams" FOR SELECT TO "authenticated"
    USING ("public"."is_team_member"("id"));
CREATE POLICY "select_if_member" ON "public"."team_members" FOR SELECT TO "authenticated"
    USING ("public"."is_team_member"("team_id"));
CREATE POLICY "select_if_owner" ON "public"."team_invites" FOR SELECT TO "authenticated"
    USING ("public"."is_team_owner"("team_id"));

GRANT SELECT ON TABLE "public"."teams" TO "authenticated";
GRANT SELECT ON TABLE "public"."team_members" TO "authenticated";
GRANT SELECT ON TABLE "public"."team_invites" TO "authenticated";

-- Supabaseの既定権限から、不要な権限を除く。
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."teams" FROM "service_role";
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."team_members" FROM "service_role";
REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLE "public"."team_invites" FROM "service_role";

-- チームの書き込み。操作者の利用者の行をロックする。所属を変える操作は、チームの行もロックして順に処理する。
CREATE FUNCTION "public"."create_team"("p_name" text) RETURNS uuid
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_team_id uuid;
begin
  if p_name is null or p_name = '' then
    raise exception 'チームの名前が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception '名前を決めていないため、チームを作れません。' using errcode = 'PT403';
  end if;

  insert into public.teams (name) values (p_name) returning id into v_team_id;
  insert into public.team_members (team_id, user_id, role)
  values (v_team_id, auth.uid(), 'owner');

  return v_team_id;
end;
$$;

CREATE FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_name is null or p_name = '' then
    raise exception 'チームの名前の変更の指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_owner(p_team_id) then
    raise exception 'このチームを管理する権限がありません。' using errcode = 'PT403';
  end if;

  update public.teams set name = p_name where id = p_team_id;
end;
$$;

CREATE FUNCTION "public"."delete_team"("p_team_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null then
    raise exception 'チームの指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_owner(p_team_id) then
    raise exception 'このチームを管理する権限がありません。' using errcode = 'PT403';
  end if;

  -- 所属と招待コードは連鎖で消える。
  delete from public.teams where id = p_team_id;
end;
$$;

CREATE FUNCTION "public"."issue_team_invite_code"("p_team_id" uuid) RETURNS text
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_code text;
begin
  if p_team_id is null then
    raise exception 'チームの指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_owner(p_team_id) then
    raise exception 'このチームを管理する権限がありません。' using errcode = 'PT403';
  end if;

  -- 暗号学的乱数の1バイトの下位5ビットでCrockford Base32の1文字を選び、12文字(60ビット)にする。
  select string_agg(
    substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', get_byte(extensions.gen_random_bytes(1), 0) % 32 + 1, 1), ''
  )
  into v_code
  from generate_series(1, 12);
  -- 招待コードがあるチームは、主キーが拒否する。
  insert into public.team_invites (team_id, code) values (p_team_id, v_code);

  return v_code;
end;
$$;

CREATE FUNCTION "public"."delete_team_invite_code"("p_team_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null then
    raise exception 'チームの指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_owner(p_team_id) then
    raise exception 'このチームを管理する権限がありません。' using errcode = 'PT403';
  end if;

  delete from public.team_invites where team_id = p_team_id;
end;
$$;

CREATE FUNCTION "public"."join_team"("p_invite_code" text) RETURNS uuid
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_team_id uuid;
begin
  if p_invite_code is null then
    raise exception '招待コードの指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception '名前を決めていないため、チームに加入できません。' using errcode = 'PT403';
  end if;

  select c.team_id into v_team_id from public.team_invites c where c.code = p_invite_code;
  if not found then
    raise exception '招待コードに一致するチームがありません。' using errcode = 'PT403';
  end if;

  insert into public.team_members (team_id, user_id)
  values (v_team_id, auth.uid())
  on conflict (team_id, user_id) do nothing;

  return v_team_id;
end;
$$;

-- 対象が自分なら脱退、他人ならチームの所有者がチームから外す。
CREATE FUNCTION "public"."remove_team_member"("p_team_id" uuid, "p_user_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_user_id is null then
    raise exception 'メンバーの指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  -- 脱退はメンバーが、ほかの人を外すのはチームの所有者が行える。
  if (p_user_id = auth.uid() and not public.is_team_member(p_team_id))
    or (p_user_id is distinct from auth.uid() and not public.is_team_owner(p_team_id)) then
    raise exception 'このメンバーを外す権限がありません。' using errcode = 'PT403';
  end if;

  delete from public.team_members where team_id = p_team_id and user_id = p_user_id;
  if not found then
    raise exception '指定した利用者はチームにいません。' using errcode = 'PT403';
  end if;
end;
$$;

CREATE FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_user_id is null or p_role is null then
    raise exception '役割の指定が不正です。' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  if not public.is_team_owner(p_team_id) then
    raise exception 'このチームを管理する権限がありません。' using errcode = 'PT403';
  end if;

  update public.team_members
  set role = p_role
  where team_id = p_team_id and user_id = p_user_id;
  if not found then
    raise exception '指定した利用者はチームにいません。' using errcode = 'PT403';
  end if;
end;
$$;

-- 所有者を加える。加える時点で、呼び出し元と同じチームのメンバーだけを加えられる。
CREATE FUNCTION "public"."add_round_owner"("p_round_id" uuid, "p_user_id" uuid) RETURNS jsonb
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

  return jsonb_build_object('revision', null::bigint, 'applied', true, 'reason', null::text);
end;
$$;

ALTER FUNCTION "public"."is_team_member"("target_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."is_team_member"("target_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."is_team_member"("target_team_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."is_team_owner"("target_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."is_team_owner"("target_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."is_team_owner"("target_team_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."create_team"("p_name" text) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."create_team"("p_name" text) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."create_team"("p_name" text) TO "authenticated";

ALTER FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) TO "authenticated";

ALTER FUNCTION "public"."delete_team"("p_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."delete_team"("p_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."delete_team"("p_team_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."issue_team_invite_code"("p_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."issue_team_invite_code"("p_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."issue_team_invite_code"("p_team_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."delete_team_invite_code"("p_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."delete_team_invite_code"("p_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."delete_team_invite_code"("p_team_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."join_team"("p_invite_code" text) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."join_team"("p_invite_code" text) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."join_team"("p_invite_code" text) TO "authenticated";

ALTER FUNCTION "public"."remove_team_member"("p_team_id" uuid, "p_user_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."remove_team_member"("p_team_id" uuid, "p_user_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."remove_team_member"("p_team_id" uuid, "p_user_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) TO "authenticated";

ALTER FUNCTION "public"."add_round_owner"("p_round_id" uuid, "p_user_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."add_round_owner"("p_round_id" uuid, "p_user_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."add_round_owner"("p_round_id" uuid, "p_user_id" uuid) TO "authenticated";

-- 読める範囲。所有者と、番号に割り当てられた利用者と同じチームのメンバーが読める。条件は2つの関数で同じにする。
CREATE FUNCTION "public"."can_read_round"("target_round_id" uuid) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from public.round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  ) or exists (
    select 1
    from public.round_shooters rs
    join public.team_members shooter_team on shooter_team.user_id = rs.user_id
    join public.team_members my_team
      on my_team.team_id = shooter_team.team_id and my_team.user_id = auth.uid()
    where rs.round_id = target_round_id
  );
$$;

-- 呼び出し元が読めるラウンドのID。
CREATE FUNCTION "public"."readable_round_ids"() RETURNS SETOF uuid
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid()
  union
  select rs.round_id
  from public.round_shooters rs
  join public.team_members shooter_team on shooter_team.user_id = rs.user_id
  join public.team_members my_team
    on my_team.team_id = shooter_team.team_id and my_team.user_id = auth.uid();
$$;

ALTER FUNCTION "public"."can_read_round"("target_round_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."can_read_round"("target_round_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."can_read_round"("target_round_id" uuid) TO "authenticated";

ALTER FUNCTION "public"."readable_round_ids"() OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."readable_round_ids"() FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."readable_round_ids"() TO "authenticated";

DROP POLICY "select_if_member" ON "public"."rounds";
CREATE POLICY "select_if_readable" ON "public"."rounds" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("id"));

DROP POLICY "select_if_member" ON "public"."round_owners";
CREATE POLICY "select_if_readable" ON "public"."round_owners" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));

DROP POLICY "select_if_member" ON "public"."round_shooters";
CREATE POLICY "select_if_readable" ON "public"."round_shooters" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));

DROP POLICY "select_if_member" ON "public"."round_events";
CREATE POLICY "select_if_readable" ON "public"."round_events" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));

DROP POLICY "select_if_member" ON "public"."distance_events";
CREATE POLICY "select_if_readable" ON "public"."distance_events" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));

DROP POLICY "select_if_member" ON "public"."round_shooter_events";
CREATE POLICY "select_if_readable" ON "public"."round_shooter_events" FOR SELECT TO "authenticated"
    USING ("public"."can_read_round"("round_id"));

DROP POLICY "select_if_member" ON "public"."distances";
CREATE POLICY "select_if_readable" ON "public"."distances" FOR SELECT TO "authenticated"
    USING (EXISTS (SELECT 1 FROM "public"."rounds" "r" WHERE "r"."id" = "distances"."round_id"));

DROP POLICY "select_if_member" ON "public"."shots";
CREATE POLICY "select_if_readable" ON "public"."shots" FOR SELECT TO "authenticated"
    USING ("round_id" IN (SELECT "public"."readable_round_ids"()));

DROP POLICY "select_if_member" ON "public"."shot_events";
CREATE POLICY "select_if_readable" ON "public"."shot_events" FOR SELECT TO "authenticated"
    USING ("round_id" IN (SELECT "public"."readable_round_ids"()));

DROP FUNCTION "public"."is_round_member"("target_round_id" "uuid");
DROP FUNCTION "public"."member_round_ids"();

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
