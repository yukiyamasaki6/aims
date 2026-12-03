begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- チームの権限の名称を、所有者(owner)から管理者(admin)へ変える。値の変換と制約の置き換えは同じトランザクションの中で行い、途中の状態を外へ見せない。

-- 人数の検査のトリガーと、値の制約を外してから、値を変換する。
ALTER TABLE "public"."team_members" DROP CONSTRAINT "team_members_role_check";

DROP TRIGGER "require_team_owner" ON "public"."team_members";
DROP FUNCTION "public"."require_team_owner"();

UPDATE "public"."team_members" SET "role" = 'admin' WHERE "role" = 'owner';

-- 権限の行は少なく、制約を外したのと同じトランザクションの中で付け直すため、全行の検査の待ちを許す(制約の無い状態と、検査していない状態を外へ見せない)。
-- squawk-ignore constraint-missing-not-valid
ALTER TABLE "public"."team_members" ADD CONSTRAINT "team_members_role_check" CHECK ("role" IN ('admin', 'member'));

-- 残るチームには管理者が1人以上いる。所属の更新と削除の直後に検査する。
CREATE FUNCTION "public"."require_team_admin"() RETURNS trigger
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  -- 削除したチームは、teamsに行が無いため対象にならない。
  if exists (
    select 1 from public.teams t
    where t.id = old.team_id
      and not exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.role = 'admin')
  ) then
    raise exception 'team_admin_required' using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

ALTER FUNCTION "public"."require_team_admin"() OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."require_team_admin"() FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER "require_team_admin" AFTER UPDATE OR DELETE ON "public"."team_members"
    FOR EACH ROW EXECUTE FUNCTION "public"."require_team_admin"();

-- チームの管理者かどうか。招待コードの閲覧のポリシーが使う。
DROP POLICY "select_if_owner" ON "public"."team_invites";

CREATE FUNCTION "public"."is_team_admin"("target_team_id" uuid) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id and tm.user_id = auth.uid() and tm.role = 'admin'
  );
$$;

ALTER FUNCTION "public"."is_team_admin"("target_team_id" uuid) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."is_team_admin"("target_team_id" uuid) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."is_team_admin"("target_team_id" uuid) TO "authenticated";

CREATE POLICY "select_if_admin" ON "public"."team_invites" FOR SELECT TO "authenticated"
    USING ("public"."is_team_admin"("team_id"));

-- チームの書き込み。署名を変えないため、関数の持ち主と実行権限は保たれる。
CREATE OR REPLACE FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_name is null or p_name = '' then
    raise exception 'team_rename_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
  end if;

  update public.teams set name = p_name where id = p_team_id;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."delete_team"("p_team_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null then
    raise exception 'team_argument_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
  end if;

  -- 所属と招待コードは連鎖で消える。
  delete from public.teams where id = p_team_id;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."issue_team_invite_code"("p_team_id" uuid) RETURNS text
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_code text;
begin
  if p_team_id is null then
    raise exception 'team_argument_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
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

CREATE OR REPLACE FUNCTION "public"."delete_team_invite_code"("p_team_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null then
    raise exception 'team_argument_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
  end if;

  delete from public.team_invites where team_id = p_team_id;
end;
$$;

-- 対象が自分なら脱退、他人ならチームの管理者がチームから外す。
CREATE OR REPLACE FUNCTION "public"."remove_team_member"("p_team_id" uuid, "p_user_id" uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_user_id is null then
    raise exception 'team_member_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  -- 脱退はメンバーが、ほかの人を外すのはチームの管理者が行える。
  if (p_user_id = auth.uid() and not public.is_team_member(p_team_id))
    or (p_user_id is distinct from auth.uid() and not public.is_team_admin(p_team_id)) then
    raise exception 'team_member_remove_forbidden' using errcode = 'PT403';
  end if;

  delete from public.team_members where team_id = p_team_id and user_id = p_user_id;
  if not found then
    raise exception 'team_member_missing' using errcode = 'PT403';
  end if;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_team_id is null or p_user_id is null or p_role is null then
    raise exception 'team_role_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
  end if;

  update public.team_members
  set role = p_role
  where team_id = p_team_id and user_id = p_user_id;
  if not found then
    raise exception 'team_member_missing' using errcode = 'PT403';
  end if;
end;
$$;

-- チームのIDは端末が決める。同じIDの再送は、呼び出し元がメンバーなら何も変えずに成功にする。
CREATE OR REPLACE FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text") RETURNS uuid
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_id is null or p_name is null or p_name = '' then
    raise exception 'team_argument_invalid' using errcode = 'PT422';
  end if;

  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'team_creator_unnamed' using errcode = 'PT403';
  end if;

  insert into public.teams (id, name) values (p_id, p_name) on conflict (id) do nothing;
  if found then
    insert into public.team_members (team_id, user_id, role)
    values (p_id, auth.uid(), 'admin');
  elsif not public.is_team_member(p_id) then
    raise exception 'team_create_forbidden' using errcode = 'PT403';
  end if;

  return p_id;
end;
$$;

-- 呼び出し元を全て替えた後に、旧い関数を消す。
DROP FUNCTION "public"."is_team_owner"("target_team_id" uuid);

commit;
