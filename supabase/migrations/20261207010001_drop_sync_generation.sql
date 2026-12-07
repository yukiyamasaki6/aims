begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 同期の世代を除く。端末は、取得の結果を届いた順にサーバーの写しにするため、世代を読まない(docs/features/rounds/sync/design.md)。
-- 作成したmigrationは適用済みの履歴と合わせるため残し、ここで表を消す。
-- squawk-ignore ban-drop-table
DROP TABLE "public"."sync_generation";

commit;
