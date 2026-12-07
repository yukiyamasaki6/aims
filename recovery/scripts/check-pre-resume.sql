-- 再開の前の確認のうち、DBの項目(権限と、削除の記録の送り先)を確かめる(recovery/mechanism.md)。
-- 読み取り専用のトランザクションで行い、結果は RESULT 行で出す。check-recovery.sh が読む。値(鍵、利用者ID、記録のID)は出さない。
-- 権限を確かめる記録と利用者は、復元先から選ぶ: 論理削除されていない記録を1件、その持ち主を1人、
-- その記録を読めないはずの利用者(持ち主でも、持ち主と同じチームのメンバーでもない利用者)を1人。
-- 匿名化先の利用者(退会した利用者の記録の付け替え先)は、実在の利用者ではないため、読めない利用者に選ばない(持ち主とチームのメンバーにはなれない)。
-- 使い方: psql -v endpoint=<期待するWorkerのURL。空なら送り先を確かめない> -f check-pre-resume.sql
\set ON_ERROR_STOP on
begin transaction read only;
select set_config('check.endpoint', :'endpoint', true);
do $$
declare
  deleted_user constant uuid := '00000000-0000-4000-8000-000000000001';
  target_round uuid;
  owner_id uuid;
  other_id uuid;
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
  -- 確かめる記録と持ち主。
  select r.id, ro.user_id into target_round, owner_id
  from public.rounds r
  join public.round_owners ro on ro.round_id = r.id
  join auth.users u on u.id = ro.user_id
  where r.disabled_at is null
  order by r.created_at desc, r.id, ro.user_id
  limit 1;
  raise notice 'RESULT round_found=%', target_round is not null;
  -- 読めないはずの利用者。読める範囲(public.can_read_round)は、持ち主と、持ち主の誰かと同じチームのメンバーである。
  select u.id into other_id
  from auth.users u
  where target_round is not null and u.id <> deleted_user
    and not exists (
      select 1 from public.round_owners ro
      where ro.round_id = target_round
        and (ro.user_id = u.id or exists (
          select 1
          from public.team_members owner_team
          join public.team_members my_team on my_team.team_id = owner_team.team_id
          where owner_team.user_id = ro.user_id and my_team.user_id = u.id)))
  order by u.created_at, u.id
  limit 1;
  raise notice 'RESULT other_found=%', other_id is not null;
  -- 権限: 利用者の権限に切り替えて読む。権限の拒否は件数ではなく denied にする。
  if owner_id is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
    begin
      set local role authenticated;
      select count(*) into n from public.rounds where id = target_round;
      reset role;
      raise notice 'RESULT owner_reads=%', n;
    exception when insufficient_privilege then
      raise notice 'RESULT owner_reads=denied';
    end;
    reset role;
  end if;
  if other_id is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', other_id, 'role', 'authenticated')::text, true);
    begin
      set local role authenticated;
      select count(*) into n from public.rounds where id = target_round;
      reset role;
      raise notice 'RESULT other_reads=%', n;
    exception when insufficient_privilege then
      raise notice 'RESULT other_reads=denied';
    end;
    reset role;
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  begin
    set local role anon;
    perform count(*) from public.rounds;
    reset role;
    raise notice 'RESULT anon=allowed';
  exception when insufficient_privilege then
    raise notice 'RESULT anon=denied';
  end;
  reset role;
end;
$$;
rollback;
