begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 呼び出し元が所有者であるラウンドのID。認可ではなく、RLSを通さずに所有者の行を引くための関数である。
-- history_roundsがround_ownersを呼び出し元の権限で読むと、RLSのcan_read_roundが全行に評価され索引が使われない。
CREATE FUNCTION "public"."owned_round_ids"() RETURNS SETOF uuid
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid()
$$;

ALTER FUNCTION "public"."owned_round_ids"() OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."owned_round_ids"() FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."owned_round_ids"() TO "authenticated";

-- 履歴の対象のラウンドは、owned_round_idsから引く。rounds以降の条件は変えない。
CREATE OR REPLACE FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb") RETURNS SETOF "public"."rounds"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    AS $$
  select r.*
  from public.owned_round_ids() o(id)
  join public.rounds r on r.id = o.id
  where r.disabled_at is null
    and r.status = 'completed'
    and (p_format is null or r.format = p_format)
    and (p_bow_type is null or r.bow_type = p_bow_type)
    and (p_date_from is null or r.date >= p_date_from)
    and (p_date_to is null or r.date <= p_date_to)
    and (p_distances is null or coalesce((
      select count(*) = jsonb_array_length(p_distances)
        and bool_and(coalesce(
          d.is_marked
          and d.distance = (c.value->>'distance')::bigint
          and (c.value->>'arrows_per_end' is null or d.arrows_per_end = (c.value->>'arrows_per_end')::bigint)
          and (c.value->>'target_face_id' is null or d.target_face_id = (c.value->>'target_face_id')::uuid),
          false))
      from (
        select dd.*, row_number() over (order by dd.position_key, dd.id) as n
        from public.distances dd
        where dd.round_id = r.id
          and dd.disabled_at is null
      ) d
      left join jsonb_array_elements(p_distances) with ordinality as c(value, n) on c.n = d.n
    ), false));
$$;

commit;
