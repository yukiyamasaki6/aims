-- 利用者のプロフィールと、認証の補助。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- postgresが今後publicに作る表とシーケンスに、anon・authenticatedへの権限と、service_roleへの使わない権限が自動で付かないようにする。
-- 必要な権限は、表ごとに明示的に付ける。
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE REFERENCES, TRIGGER, TRUNCATE, MAINTAIN ON TABLES FROM service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- 更新の時刻。全ての表の更新トリガーが使う。
CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;

-- 利用者の名前。NULLは決めていないことで、決めた名前は空にもNULLにも戻せない。
CREATE FUNCTION public.keep_user_name() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if old.name is not null and new.name is null then
    raise exception 'user_name_required' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.keep_user_name() FROM PUBLIC, anon, authenticated;

CREATE TABLE public.users (
    id uuid NOT NULL,
    name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_name_not_empty CHECK (name <> ''),
    CONSTRAINT users_pkey PRIMARY KEY (id),
    CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TRIGGER keep_user_name BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.keep_user_name();

CREATE TRIGGER set_users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

GRANT UPDATE ON TABLE public.users TO authenticated;

-- 名前は誰のものも読める。読める列はidとnameだけである。
GRANT SELECT(id) ON TABLE public.users TO authenticated;

GRANT SELECT(name) ON TABLE public.users TO authenticated;

-- 認証の利用者の作成に合わせて、プロフィールの行を作る。
CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.users (id)
  values (new.id);
  return new;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- アクセストークンの発行のフック(config.tomlの[auth.hook.custom_access_token])。
-- 発行するのは、メールのコード、更新、メールアドレスの変更、Googleでの認証だけで、ほかの認証の方法(パスワードなど)では発行しない。
CREATE FUNCTION public.email_otp_access_token_hook(event jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if event ->> 'authentication_method' in ('otp', 'token_refresh', 'email_change', 'oauth') then
    return jsonb_build_object('claims', event -> 'claims');
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'authentication_method_not_allowed'));
end;
$$;

REVOKE EXECUTE ON FUNCTION public.email_otp_access_token_hook(event jsonb) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.email_otp_access_token_hook(event jsonb) TO supabase_auth_admin;

-- Googleの認証手段を解除する前に、メールアドレスの認証手段が無ければ作る(docs/features/account/link-google/design.md)。
CREATE FUNCTION public.ensure_email_identity() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'email_identity_forbidden' using errcode = 'PT403';
  end if;

  -- 同じ利用者の同時の呼び出しで2行作らないよう、利用者の行をロックする。確認済みのアドレスを持つ利用者だけが対象。
  select u.email into v_email
  from auth.users u
  where u.id = v_uid
    and u.email_confirmed_at is not null
    and coalesce(u.email, '') <> ''
  for update;
  if not found then
    raise exception 'email_identity_forbidden' using errcode = 'PT403';
  end if;

  if exists (
    select 1 from auth.identities i where i.user_id = v_uid and i.provider = 'email'
  ) then
    return;
  end if;

  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (
    v_uid::text,
    v_uid,
    jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
    'email',
    now(),
    now(),
    now()
  );
end;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_email_identity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_email_identity() TO authenticated;

-- アカウントを残したまま、確認済みの利用者のメールアドレスの認証手段を消すことを拒否する。
CREATE FUNCTION public.keep_email_identity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  -- 利用者の削除の連鎖では、利用者の行が先に消えているため通る。確認していない利用者は、認証サービスが未確認のメールの手段を消すため通す。
  if exists (
    select 1 from auth.users u where u.id = old.user_id and u.email_confirmed_at is not null
  ) then
    raise exception 'email_identity_required';
  end if;
  return old;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.keep_email_identity() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER keep_email_identity BEFORE DELETE ON auth.identities FOR EACH ROW WHEN (old.provider = 'email') EXECUTE FUNCTION public.keep_email_identity();

CREATE POLICY select_all_authenticated ON public.users FOR SELECT TO authenticated USING (true);

CREATE POLICY update_own ON public.users FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

commit;
