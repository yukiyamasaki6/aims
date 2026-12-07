begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 登録を完了しなかった利用者(メールアドレスを確認していない)を、最後の提供から3年で消す(docs/features/account/legal/design.md)。
-- 最後の提供日は、作成の時刻と4つの送付の時刻のうち最も新しい時刻。pg_cronの仕事が毎日1回呼ぶ。
-- delete_accountを通らないので、法定記録も削除の記録も作らず、外部への要求も出さない。消した件数を返す。
-- 例外のときはその回の削除が全て取り消され、翌日の実行が同じ条件でやり直す。
CREATE FUNCTION "private"."expire_incomplete_registrations"() RETURNS integer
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
      and u.email is not null
      and u.email <> ''
      and u.id <> v_deleted_user
      -- greatestはnullを無視する。
      and greatest(
        u.created_at,
        u.confirmation_sent_at,
        u.recovery_sent_at,
        u.email_change_sent_at,
        u.reauthentication_sent_at
      ) < now() - interval '3 years'
    order by u.id
  loop
    perform public.purge_account(v_user_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

ALTER FUNCTION "private"."expire_incomplete_registrations"() OWNER TO "postgres";

REVOKE EXECUTE ON FUNCTION "private"."expire_incomplete_registrations"() FROM PUBLIC, "anon", "authenticated", "service_role";

-- 毎日04:00(JST)に、予約したpostgresとして実行する。同じ名前で予約し直すと置き換わるので、当て直しても重複しない。
-- 実行の記録は、ダッシュボードの「Integrations」の「Cron」か、cron.job_run_detailsで見る。
CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";

SELECT cron.schedule(
  'expire-incomplete-registrations',
  '0 19 * * *',
  'select private.expire_incomplete_registrations()'
);

commit;
