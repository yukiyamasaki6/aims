-- 再開の前の確認のうち、DBの項目(権限と、削除の記録の送り先)を確かめる(recovery/mechanism.md)。
-- 読み取り専用のトランザクションで行い、結果は RESULT 行で出す。check-recovery.sh が読む。値(鍵、利用者ID)は出さない。
-- 使い方: psql -v round=<ラウンドID> -v owner=<持ち主の利用者ID> -v other=<読めないはずの利用者ID> -v endpoint=<期待するWorkerのURL。空なら送り先を確かめない> -f check-pre-resume.sql
\set ON_ERROR_STOP on
begin transaction read only;
select set_config('check.round', :'round', true), set_config('check.owner', :'owner', true),
  set_config('check.other', :'other', true), set_config('check.endpoint', :'endpoint', true);
do $$
declare
  target_round uuid := current_setting('check.round')::uuid;
  owner_id uuid := current_setting('check.owner')::uuid;
  other_id uuid := current_setting('check.other')::uuid;
  expected text := current_setting('check.endpoint');
  found_endpoint text;
  found_key text;
  n bigint;
begin
  -- 削除の記録の送り先(Vaultの2件)。送り先へ要求は送らない。
  select decrypted_secret into found_endpoint from vault.decrypted_secrets where name = 'account_deletion_log_endpoint';
  select decrypted_secret into found_key from vault.decrypted_secrets where name = 'account_deletion_log_key';
  raise notice 'RESULT destination_endpoint_present=%', found_endpoint is not null;
  raise notice 'RESULT destination_key_present=%', coalesce(found_key, '') <> '';
  raise notice 'RESULT destination_matches=%',
    expected <> '' and found_endpoint is not null and rtrim(found_endpoint, '/') = rtrim(expected, '/');
  -- 指定のラウンドと利用者が実在するか。
  raise notice 'RESULT round_exists=%', exists (select 1 from public.rounds where id = target_round);
  raise notice 'RESULT owner_exists=%', exists (select 1 from auth.users where id = owner_id);
  raise notice 'RESULT other_exists=%', exists (select 1 from auth.users where id = other_id);
  -- 権限: 利用者の権限に切り替えて読む。
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.rounds where id = target_round;
  raise notice 'RESULT owner_reads=%', n;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.rounds where id = target_round;
  raise notice 'RESULT other_reads=%', n;
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  begin
    set local role anon;
    perform count(*) from public.rounds where id = target_round;
    reset role;
    raise notice 'RESULT anon=allowed';
  exception when insufficient_privilege then
    raise notice 'RESULT anon=denied';
  end;
  reset role;
end;
$$;
rollback;
