-- アカウントの削除と、未完了の登録の期限切れ削除。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 削除済みの利用者。履歴の作成者などを匿名化する行き先で、無期限に停止し、サインインできない。
INSERT INTO auth.users (instance_id, id, aud, role, banned_until, confirmation_token, recovery_token, email_change_token_new, email_change, created_at, updated_at)
VALUES ('00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', '9999-01-01 00:00:00+00', '', '', '', '', now(), now());

-- 削除の記録と法定記録をWorkerへ送る。
CREATE EXTENSION IF NOT EXISTS http WITH SCHEMA extensions;

-- アカウント削除の入口。削除の記録と同じ要求で、第三者提供の法定記録(メールアドレスと登録日時)もWorkerへ送る(docs/features/account/legal/design.md)。
-- Workerが暗号化してR2のprovision-records/へ置く。記録を残せなければ、削除を取り消す。
CREATE FUNCTION public.delete_account(expected_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET statement_timeout TO '60s'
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

REVOKE EXECUTE ON FUNCTION public.delete_account(expected_user_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_account(expected_user_id uuid) TO authenticated;

-- アカウント削除の本体。
CREATE FUNCTION public.purge_account(target_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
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

REVOKE EXECUTE ON FUNCTION public.purge_account(target_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 登録を完了しなかった利用者(メールアドレスを確認していない)を、最後の提供から3年で消す(docs/features/account/legal/design.md)。
-- 最後の提供日は、作成の時刻と、確認と復旧の送付の時刻のうち最も新しい時刻。pg_cronの仕事が毎日1回呼ぶ。
-- delete_accountを通らないので、法定記録も削除の記録も作らず、外部への要求も出さない。消した件数を返す。
-- 例外のときはその回の削除が全て取り消され、翌日の実行が同じ条件でやり直す。
CREATE FUNCTION private.expire_incomplete_registrations() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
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

REVOKE EXECUTE ON FUNCTION private.expire_incomplete_registrations() FROM PUBLIC, anon, authenticated, service_role;

-- 毎日04:00(JST)に、予約したpostgresとして実行する。同じ名前で予約し直すと置き換わるので、当て直しても重複しない。
-- 実行の記録は、ダッシュボードの「Integrations」の「Cron」か、cron.job_run_detailsで見る。
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

SELECT cron.schedule(
  'expire-incomplete-registrations',
  '0 19 * * *',
  'select private.expire_incomplete_registrations()'
);

commit;
