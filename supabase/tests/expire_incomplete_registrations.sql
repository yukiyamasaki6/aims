-- 未完了の登録の期限削除(private.expire_incomplete_registrations)の振る舞いを確認する。
--   - メールアドレスを確認していない利用者のうち、最後の送付から3年を過ぎたものだけを、関係する行とともに消す
--   - 3年以内の未完了の登録、作成は古くても送り直しが新しい未完了の登録、確認済みの古い利用者、削除済みの利用者の特別な行は残す
--   - 削除の経路(法定記録と削除の記録)を通らないため、記録先に届かなくても成功する
--   - 毎日04:00(JST)に実行する予約(pg_cron)が存在する
-- 時刻は、このトランザクションのnow()から暦の3年を引き、±1時間ずらして作る。now()とclock_timestamp()のどちらで判定しても結果が変わらない幅である。

begin;

select plan(4);

-- ============================================================
-- fixture
-- ============================================================

create function pg_temp.uid(p_alias text) returns uuid
language sql immutable
as $$ select md5('expire_incomplete_registrations/' || p_alias)::uuid $$;

create function pg_temp.deleted_user() returns uuid
language sql immutable
as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;

-- 3年前からp_hours時間ずらした時刻。負なら3年より前。
create function pg_temp.three_years_ago(p_hours int) returns timestamptz
language sql stable
as $$ select now() - interval '3 years' + make_interval(hours => p_hours) $$;

-- 認証コードを送っただけの未完了の登録。ローカルの認証サービスが新しいアドレスへの送付で作る行
-- (auth.users、メールの手段、確認のトークン。public.usersはトリガーが作る)と同じ形にする。
create function pg_temp.mk_pending(p_alias text, p_created_at timestamptz, p_sent_at timestamptz) returns void
language plpgsql
as $$
declare
  v_id uuid := pg_temp.uid(p_alias);
  v_email text := lower(p_alias) || '@example.test';
  v_token text := md5('token/' || p_alias);
  v_meta jsonb := jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', false, 'phone_verified', false);
begin
  insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, confirmation_sent_at, confirmation_token,
    raw_app_meta_data, raw_user_meta_data, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email, p_created_at, p_sent_at, p_sent_at, v_token,
    '{"provider":"email","providers":["email"]}', v_meta, '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, v_meta, 'email', p_created_at, p_created_at, p_created_at);
  insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to, created_at, updated_at)
  values (pg_temp.uid(p_alias || '.ott'), v_id, 'confirmation_token', v_token, v_email, p_sent_at, p_sent_at);
end;
$$;

-- 期限切れ: 作成と送付が3年と1時間前。
select pg_temp.mk_pending('Expired', pg_temp.three_years_ago(-1), pg_temp.three_years_ago(-1));
-- 境界の内: 作成と送付が3年より1時間新しい。
select pg_temp.mk_pending('Recent', pg_temp.three_years_ago(1), pg_temp.three_years_ago(1));
-- 作成は4年前で、認証コードの送り直しが3年より1時間新しい。
select pg_temp.mk_pending('Resent', now() - interval '4 years', pg_temp.three_years_ago(1));

-- 確認済みの古い利用者: 作成、送付、確認、最後のサインインが全て4年前。
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, confirmation_sent_at, email_confirmed_at, last_sign_in_at,
  raw_app_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', pg_temp.uid('Confirmed'), 'authenticated', 'authenticated', 'confirmed@example.test',
  now() - interval '4 years', now() - interval '4 years', now() - interval '4 years', now() - interval '4 years', now() - interval '4 years',
  '{"provider":"email","providers":["email"]}', '', '', '', '');
insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values (pg_temp.uid('Confirmed')::text, pg_temp.uid('Confirmed'),
  jsonb_build_object('sub', pg_temp.uid('Confirmed')::text, 'email', 'confirmed@example.test', 'email_verified', true, 'phone_verified', false),
  'email', now() - interval '4 years', now() - interval '4 years', now() - interval '4 years');

-- 削除済みの利用者の特別な行(アドレスと確認の時刻はnullのまま)は、作成から3年を過ぎた本番の形にする。
update auth.users set created_at = now() - interval '4 years' where id = pg_temp.deleted_user();

-- 記録先を、到達できない宛先にする。期限削除が削除の経路を通れば、記録を送れずに失敗する。
delete from vault.secrets where name in ('account_deletion_log_endpoint', 'account_deletion_log_key');
select vault.create_secret('http://127.0.0.1:1/', 'account_deletion_log_endpoint');
select vault.create_secret('test-key', 'account_deletion_log_key');

-- ---- 測定の補助 ----

-- 利用者の行を持つ表の内容の指紋。p_excludedの利用者の行を除いて数える。
create function pg_temp.fingerprint(p_excluded uuid) returns jsonb
language plpgsql stable
as $$
declare
  v_target record;
  v_result jsonb := '{}';
  v_hash text;
begin
  for v_target in
    select * from (values
      ('auth.users', 'id'), ('public.users', 'id'), ('auth.identities', 'user_id'), ('auth.one_time_tokens', 'user_id')
    ) as t(tbl, col)
  loop
    execute format(
      'select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), ''[]'')::text) from %s t where t.%I is distinct from $1',
      v_target.tbl, v_target.col
    ) using p_excluded into v_hash;
    v_result := v_result || jsonb_build_object(v_target.tbl, v_hash);
  end loop;
  return v_result;
end;
$$;

-- 利用者を指す全ての外部キーの列(auth.usersとpublic.usersを参照する全スキーマ)と、両方の表そのもので、指定した利用者の行を数える。
create function pg_temp.remaining_rows(p_user uuid) returns bigint
language plpgsql
as $$
declare
  v_ref record;
  v_count bigint;
  v_total bigint;
begin
  select (select count(*) from auth.users where id = p_user) + (select count(*) from public.users where id = p_user) into v_total;
  for v_ref in
    select c.conrelid::regclass::text as tbl, a.attname::text as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f' and c.confrelid in ('public.users'::regclass, 'auth.users'::regclass)
  loop
    execute format('select count(*) from %s where %I::text = $1::text', v_ref.tbl, v_ref.col) into v_count using p_user;
    v_total := v_total + v_count;
  end loop;
  return v_total;
end;
$$;

-- ============================================================
-- 期限削除
-- ============================================================

create temp table ex_before as select pg_temp.fingerprint(pg_temp.uid('Expired')) as snap;
select lives_ok(
  $$select private.expire_incomplete_registrations()$$,
  '期限削除は、記録先に届かない設定でも成功する'
);

select is(
  pg_temp.remaining_rows(pg_temp.uid('Expired')),
  0::bigint,
  '最後の送付から3年を過ぎた未完了の登録は、認証の利用者・プロフィール・メールの手段・確認のトークンを含め、利用者を指す行が残らない'
);

select is(
  pg_temp.fingerprint(pg_temp.uid('Expired')),
  (select snap from ex_before),
  '3年以内の未完了の登録、送り直しが3年以内の未完了の登録、確認済みの古い利用者、削除済みの利用者の特別な行は、実行の前と同一である'
);

select results_eq(
  $$select schedule, command, active from cron.job where jobname = 'expire-incomplete-registrations'$$,
  $$values ('0 19 * * *'::text, 'select private.expire_incomplete_registrations()'::text, true)$$,
  '期限削除は、毎日04:00(JST)に実行するよう予約されている'
);

select * from finish();

rollback;
