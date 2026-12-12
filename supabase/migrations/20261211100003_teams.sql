-- チーム。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 招待コードの暗号学的乱数を作る。
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 残るチームには管理者が1人以上いる。所属の更新と削除の直後に検査する。
CREATE FUNCTION public.require_team_admin() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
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

REVOKE EXECUTE ON FUNCTION public.require_team_admin() FROM PUBLIC;

-- チーム、所属、招待コード。招待コードは読める人が違うため別の表にし、チームごとに0か1行である。
CREATE TABLE public.teams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT teams_name_not_empty CHECK (name <> ''),
    CONSTRAINT teams_pkey PRIMARY KEY (id)
);

CREATE TRIGGER set_teams_updated_at BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.teams TO authenticated;

CREATE TABLE public.team_members (
    team_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_members_role_check CHECK (role IN ('admin', 'member')),
    CONSTRAINT team_members_user_not_deleted_user CHECK (user_id <> '00000000-0000-4000-8000-000000000001'::uuid),
    CONSTRAINT team_members_pkey PRIMARY KEY (team_id, user_id),
    CONSTRAINT team_members_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE CASCADE,
    CONSTRAINT team_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);

CREATE INDEX team_members_user_id_idx ON public.team_members USING btree (user_id);

CREATE TRIGGER require_team_admin AFTER DELETE OR UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.require_team_admin();

CREATE TRIGGER set_team_members_updated_at BEFORE UPDATE ON public.team_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.team_members TO authenticated;

-- チームの招待コード。expires_atがNULLなら無期限。
CREATE TABLE public.team_invites (
    team_id uuid NOT NULL,
    code text NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_invites_pkey PRIMARY KEY (team_id),
    CONSTRAINT team_invites_code_key UNIQUE (code),
    CONSTRAINT team_invites_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE CASCADE
);

CREATE TRIGGER set_team_invites_updated_at BEFORE UPDATE ON public.team_invites FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.team_invites TO authenticated;

-- チームの情報の閲覧。
CREATE FUNCTION public.is_team_member(target_team_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id and tm.user_id = auth.uid()
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_team_member(target_team_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_team_member(target_team_id uuid) TO authenticated;

-- チームの管理者かどうか。招待コードの閲覧のポリシーが使う。
CREATE FUNCTION public.is_team_admin(target_team_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = target_team_id and tm.user_id = auth.uid() and tm.role = 'admin'
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_team_admin(target_team_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_team_admin(target_team_id uuid) TO authenticated;

-- チームの書き込み。多くは操作者の利用者の行をロックする(招待コードの発行と参加はロックしない)。所属を変える操作は、チームの行もロックして順に処理する。
-- 
-- チームのIDはDBが決める。作った人が管理者になる。
CREATE FUNCTION public.create_team(p_name text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_team_id uuid;
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'team_creator_unnamed' using errcode = 'PT409';
  end if;

  insert into public.teams (name) values (p_name) returning id into v_team_id;
  insert into public.team_members (team_id, user_id, role)
  values (v_team_id, auth.uid(), 'admin');

  return v_team_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.create_team(p_name text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_team(p_name text) TO authenticated;

CREATE FUNCTION public.rename_team(p_team_id uuid, p_name text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'rename_team_forbidden' using errcode = 'PT403';
  end if;

  update public.teams set name = p_name where id = p_team_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.rename_team(p_team_id uuid, p_name text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rename_team(p_team_id uuid, p_name text) TO authenticated;

CREATE FUNCTION public.delete_team(p_team_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'delete_team_forbidden' using errcode = 'PT403';
  end if;

  -- 所属と招待コードは連鎖で消える。
  delete from public.teams where id = p_team_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_team(p_team_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_team(p_team_id uuid) TO authenticated;

-- 発行。有効期間は秒数で受け、期限はサーバーの時刻から決める。秒数の範囲は確かめない(選択肢は画面だけが持つ)。
-- 期限切れの行は消してから入れる。期限内の行があれば、主キーの違反(23505)で失敗する。戻り値は、発行したコードと期限(チームの無期限はNULL)の1行である。
create function public.issue_team_invite_code(p_team_id uuid, p_valid_seconds integer) returns table (code text, expires_at timestamptz)
language plpgsql security definer set search_path to '' as $$
declare v_code text; v_expires_at timestamptz := now() + make_interval(secs => p_valid_seconds);
begin
  if not public.is_team_admin(p_team_id) then
    raise exception 'issue_team_invite_code_forbidden' using errcode = 'PT403';
  end if;
  delete from public.team_invites i where i.team_id = p_team_id and i.expires_at <= now();
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', get_byte(extensions.gen_random_bytes(1), 0) % 32 + 1, 1), '')
    into v_code from generate_series(1, 12);
  insert into public.team_invites (team_id, code, expires_at)
    values (p_team_id, v_code, v_expires_at);
  return query select v_code, v_expires_at;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.issue_team_invite_code(p_team_id uuid, p_valid_seconds integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_team_invite_code(p_team_id uuid, p_valid_seconds integer) TO authenticated;

CREATE FUNCTION public.delete_team_invite_code(p_team_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  if not public.is_team_admin(p_team_id) then
    raise exception 'delete_team_invite_code_forbidden' using errcode = 'PT403';
  end if;

  delete from public.team_invites where team_id = p_team_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_team_invite_code(p_team_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_team_invite_code(p_team_id uuid) TO authenticated;

-- 参加。1つの文でコードと期限を照合する。
create function public.join_team(p_invite_code text) returns uuid
language plpgsql security definer set search_path to '' as $$
declare v_team_id uuid;
begin
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'team_joiner_unnamed' using errcode = 'PT409';
  end if;
  select c.team_id into v_team_id from public.team_invites c
    where c.code = p_invite_code and (c.expires_at is null or c.expires_at > now());
  if not found then
    raise exception 'team_invite_code_unmatched' using errcode = 'PT409';
  end if;
  insert into public.team_members (team_id, user_id) values (v_team_id, auth.uid())
    on conflict (team_id, user_id) do nothing;
  return v_team_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.join_team(p_invite_code text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_team(p_invite_code text) TO authenticated;

-- 参加の前の確認。招待コードの持ち主へ、対象を見分ける情報だけを返し、閲覧の権限は増やさない。
create function public.lookup_team_invite(p_invite_code text) returns table (name text, admin_names text[], member_count integer)
language plpgsql stable security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.users u where u.id = auth.uid()) then
    raise exception 'lookup_team_invite_forbidden' using errcode = 'PT403';
  end if;
  return query
    select t.name, array(
      select u.name from public.team_members tm join public.users u on u.id = tm.user_id
      where tm.team_id = t.id and tm.role = 'admin'
      order by tm.created_at, tm.user_id
    ), (select count(*)::integer from public.team_members tm where tm.team_id = t.id)
    from public.team_invites i join public.teams t on t.id = i.team_id
    where i.code = p_invite_code and (i.expires_at is null or i.expires_at > now());
  if not found then raise exception 'team_invite_code_unmatched' using errcode = 'PT409'; end if;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.lookup_team_invite(p_invite_code text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_team_invite(p_invite_code text) TO authenticated;

-- 対象が自分なら脱退、他人ならチームの管理者がチームから外す。
CREATE FUNCTION public.remove_team_member(p_team_id uuid, p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  -- 脱退はメンバーが、ほかの人を外すのはチームの管理者が行える。
  if (p_user_id = auth.uid() and not public.is_team_member(p_team_id))
    or (p_user_id is distinct from auth.uid() and not public.is_team_admin(p_team_id)) then
    raise exception 'remove_team_member_forbidden' using errcode = 'PT403';
  end if;

  delete from public.team_members where team_id = p_team_id and user_id = p_user_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_team_member(p_team_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_team_member(p_team_id uuid, p_user_id uuid) TO authenticated;

CREATE FUNCTION public.set_team_member_role(p_team_id uuid, p_user_id uuid, p_role text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform 1 from public.users where id = auth.uid() for key share;
  perform 1 from public.teams where id = p_team_id for update;
  if not public.is_team_admin(p_team_id) then
    raise exception 'set_team_member_role_forbidden' using errcode = 'PT403';
  end if;

  update public.team_members
  set role = p_role
  where team_id = p_team_id and user_id = p_user_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.set_team_member_role(p_team_id uuid, p_user_id uuid, p_role text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_team_member_role(p_team_id uuid, p_user_id uuid, p_role text) TO authenticated;

CREATE POLICY select_if_member ON public.teams FOR SELECT TO authenticated USING (public.is_team_member(id));

CREATE POLICY select_if_member ON public.team_members FOR SELECT TO authenticated USING (public.is_team_member(team_id));

CREATE POLICY select_if_admin ON public.team_invites FOR SELECT TO authenticated USING (public.is_team_admin(team_id) AND (expires_at IS NULL OR expires_at > now()));

commit;
