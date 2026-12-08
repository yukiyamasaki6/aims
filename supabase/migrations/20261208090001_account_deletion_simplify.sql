begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- アカウント削除と、メールの手段の確保と、未完了の登録の期限切れ削除から、結果が変わらない検査を除く(docs/features/account/delete-account/design.md)。
-- - 「削除済みの利用者」は禁止済みでサインインできず、purge_accountも拒否するため、その利用者IDの拒否を除く。
-- - delete_accountの利用者の行のロックを除く。同じ利用者の削除はpurge_accountの先頭のロックで直列になり、行が無い要求はメールアドレスの欠落の検査が拒否する。
-- - amrの型の検査を除く。型が違えば、変換の例外で同じく拒否になる。
-- - ensure_email_identityのSSOと論理削除の条件を除く。どちらも使っていない。
-- - 期限切れ削除の対象の、メールアドレスの有無の条件と、メールの変更と再認証の送付の時刻を除く。どちらの送付もサインインが要り、未確認の利用者はサインインできない。

CREATE OR REPLACE FUNCTION "public"."delete_account"(expected_user_id uuid) RETURNS void
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    SET "statement_timeout" TO '60s'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_checked_at numeric := extract(epoch from clock_timestamp());
  v_email text;
  v_created_at timestamptz;
  v_endpoint text;
  v_key text;
  v_status integer;
begin
  if v_uid is null or expected_user_id is distinct from v_uid then
    raise exception 'account_deletion_forbidden' using errcode = 'PT403';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) as e
    where e ->> 'method' = 'otp'
      and (e ->> 'timestamp')::numeric between v_checked_at - 60 and v_checked_at
  ) then
    raise exception 'otp_confirmation_required' using errcode = 'PT403';
  end if;

  -- 法定記録の内容は、削除で消える前に読む。アドレスが無ければ(利用者が既に無い場合を含む)記録を残せないので、削除しない。
  select u.email, u.created_at into v_email, v_created_at
  from auth.users u where u.id = v_uid;
  if v_email is null or v_email = '' then
    raise exception 'account_deletion_email_missing';
  end if;

  perform public.purge_account(v_uid);

  -- 法定記録と削除の記録を、バックアップの外(R2)へ同期に書く。書けなければ例外で削除を取り消す。
  select s.decrypted_secret into v_endpoint
  from vault.decrypted_secrets s where s.name = 'account_deletion_log_endpoint';
  if v_endpoint is null then
    raise exception 'account_deletion_log_unconfigured';
  end if;
  if v_endpoint = 'disabled' then
    return;
  end if;

  select s.decrypted_secret into v_key
  from vault.decrypted_secrets s where s.name = 'account_deletion_log_key';
  if v_key is null then
    raise exception 'account_deletion_log_unconfigured';
  end if;

  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '3000');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '5000');
  select r.status into v_status
  from extensions.http((
    'POST',
    v_endpoint,
    array[extensions.http_header('Authorization', 'Bearer ' || v_key)],
    'application/json',
    jsonb_build_object('user_id', v_uid, 'email', v_email, 'created_at', v_created_at)::text
  )::extensions.http_request) as r;
  if v_status is null or v_status not between 200 and 299 then
    raise exception 'account_deletion_log_failed';
  end if;
end;
$$;

CREATE OR REPLACE FUNCTION public.ensure_email_identity() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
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

-- 最後の提供日は、作成の時刻と、確認と復旧の送付の時刻のうち最も新しい時刻。
CREATE OR REPLACE FUNCTION "private"."expire_incomplete_registrations"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_deleted_user constant uuid := '00000000-0000-4000-8000-000000000001';
  v_user_id uuid;
  v_count integer := 0;
begin
  for v_user_id in
    select u.id
    from auth.users u
    where u.email_confirmed_at is null
      and u.id <> v_deleted_user
      -- greatestはnullを無視する。
      and greatest(u.created_at, u.confirmation_sent_at, u.recovery_sent_at) < now() - interval '3 years'
    order by u.id
  loop
    perform public.purge_account(v_user_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

commit;
