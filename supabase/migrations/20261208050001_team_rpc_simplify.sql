begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- チームのRPCから、画面の結果が変わらない検査を除き、作成の再送を1つにまとめる仕組みをなくす(docs/features/teams/design.md)。
-- 引数のnull・空の検査(PT422): チームIDのnullは認可の検査が拒否し、名前のnull・空は表の制約が拒否し、招待コードのnullは一致なしになる。
-- remove_team_member・set_team_member_role: 対象がメンバーでないときの拒否を除く(何も変えずに成功する)。
-- create_team: IDを端末から受けず、DBが決める。同じIDの再送をまとめる分岐を除く。

CREATE OR REPLACE FUNCTION "public"."rename_team"("p_team_id" uuid, "p_name" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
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
  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  -- 脱退はメンバーが、ほかの人を外すのはチームの管理者が行える。
  if (p_user_id = auth.uid() and not public.is_team_member(p_team_id))
    or (p_user_id is distinct from auth.uid() and not public.is_team_admin(p_team_id)) then
    raise exception 'team_member_remove_forbidden' using errcode = 'PT403';
  end if;

  delete from public.team_members where team_id = p_team_id and user_id = p_user_id;
end;
$$;

CREATE OR REPLACE FUNCTION "public"."set_team_member_role"("p_team_id" uuid, "p_user_id" uuid, "p_role" text) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  if not public.is_team_admin(p_team_id) then
    raise exception 'team_admin_forbidden' using errcode = 'PT403';
  end if;

  update public.team_members
  set role = p_role
  where team_id = p_team_id and user_id = p_user_id;
end;
$$;

CREATE OR REPLACE FUNCTION public.join_team(p_invite_code text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_team_id uuid;
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'team_joiner_unnamed' using errcode = 'PT403';
  end if;

  select c.team_id into v_team_id from public.team_invites c where c.code = p_invite_code;
  if not found then
    raise exception 'team_invite_code_unmatched' using errcode = 'PT403';
  end if;

  insert into public.team_members (team_id, user_id)
  values (v_team_id, auth.uid())
  on conflict (team_id, user_id) do nothing;

  return v_team_id;
end;
$function$;

DROP FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text");

-- チームのIDはDBが決める。作った人が管理者になる。
CREATE FUNCTION "public"."create_team"("p_name" text) RETURNS uuid
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_team_id uuid;
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'team_creator_unnamed' using errcode = 'PT403';
  end if;

  insert into public.teams (name) values (p_name) returning id into v_team_id;
  insert into public.team_members (team_id, user_id, role)
  values (v_team_id, auth.uid(), 'admin');

  return v_team_id;
end;
$$;

ALTER FUNCTION "public"."create_team"("p_name" text) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."create_team"("p_name" text) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."create_team"("p_name" text) TO "authenticated";

commit;
