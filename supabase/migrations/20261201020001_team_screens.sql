begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- チームのIDは端末が決める。同じIDの再送は、呼び出し元がメンバーなら何も変えずに成功にする。
DROP FUNCTION "public"."create_team"("p_name" "text");

CREATE FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text") RETURNS uuid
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
    values (p_id, auth.uid(), 'owner');
  elsif not public.is_team_member(p_id) then
    raise exception 'team_create_forbidden' using errcode = 'PT403';
  end if;

  return p_id;
end;
$$;

ALTER FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text") OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."create_team"("p_id" uuid, "p_name" "text") TO "authenticated";

commit;
