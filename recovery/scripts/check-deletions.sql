-- 削除の記録の利用者が、復元先に残っていないことを確かめる(recovery/mechanism.md)。
-- 読み取り専用のトランザクションで行い、結果は RESULT 行で出す。check-recovery.sh が読む。
-- 使い方: psql -v ids=<利用者IDをカンマでつないだ文字列> -f check-deletions.sql
\set ON_ERROR_STOP on
begin transaction read only;
select set_config('check.ids', :'ids', true);
do $$
declare
  ids uuid[] := string_to_array(current_setting('check.ids'), ',')::uuid[];
begin
  raise notice 'RESULT users=%', (select count(*) from auth.users where id = any (ids));
  raise notice 'RESULT identities=%', (select count(*) from auth.identities where user_id = any (ids));
end;
$$;
rollback;
