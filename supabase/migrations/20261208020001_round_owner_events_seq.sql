begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 所有者の変更履歴の順も、ほかの変更の履歴の表と同じ自動の連番(seq)で持つ(docs/features/rounds/co-ownership/design.md)。
-- 書き込みのRPCは、ラウンドの行を排他ロックしてから履歴へ追記する。
-- seqは追記のときに振られるので、この順を保つと、同じラウンドの履歴のseqは確定の順に並ぶ。追加を取り消せる人の判定はこの順を前提にする。

-- RPCが値を書く誤りを失敗にするため、generated alwaysにする(修復で元の値を戻すときだけoverriding system valueを書く)。
-- 本番の履歴の表は空で、書き直しの時間はかからない。
-- squawk-ignore adding-field-with-default
ALTER TABLE "public"."round_owner_events" ADD COLUMN "seq" bigint GENERATED ALWAYS AS IDENTITY;

-- 最後の追加はseqで選ぶ。created_atは15分の期限の起点として返す。
-- CREATE OR REPLACEは、関数の所有者と実行権限を保つ。
CREATE OR REPLACE FUNCTION "public"."own_round_owner_additions"("p_round_id" uuid)
    RETURNS TABLE ("user_id" uuid, "added_at" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select ro.user_id, added.created_at
  from round_owners ro
  cross join lateral (
    select e.author_id, e.created_at
    from round_owner_events e
    where e.round_id = ro.round_id and e.user_id = ro.user_id and e.type = 'ADDED'
    order by e.seq desc
    limit 1
  ) added
  where ro.round_id = p_round_id and ro.user_id <> auth.uid() and added.author_id = auth.uid();
$$;

commit;
