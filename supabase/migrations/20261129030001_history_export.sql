begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 点数一覧のCSV出力の読取。p_idsがnullの初回は、条件に一致する全項目のIDを画面の順に並べた"ids"と、先頭からp_limit件の"items"を返す。
-- p_idsがある続きは、条件を適用せず、空の"ids"と、指定したIDの順の"items"を返す。どちらも、呼び出し元が属する完了した有効なラウンドの、有効な距離と矢だけを返す。
-- 得点の範囲、距離の行、並びの式は、rounds_listとdistances_listと同じにする。
-- 項目は [ラウンドID, 名前, 実施日, 種別, 弓種, 射つ順の距離の配列]、
-- 距離は [有効な全距離の中の番号, Marked, 距離, 射数/エンド, 総エンド数, 的のID, エンドとマス番号の順の矢の配列]、
-- 矢は [エンド, マス番号, 素点, 点数] である。
CREATE FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir,
        coalesce(p_score_direction in ('asc', 'desc'), false) or p_score_min is not null or p_score_max is not null as needs_total
    ),
    ordered as (
      select
        c.id,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as n
      from (
        select
          r.id,
          r.created_at,
          case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
          case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances) r
        cross join lateral (
          select coalesce(sum(s.score_int), 0) as total
          from distances d
          join shots s on s.distance_id = d.id
          where p.needs_total
            and d.round_id = r.id
            and d.disabled_at is null
            and s.disabled_at is null
        ) t
        where p_ids is null
          and (p_score_min is null or t.total >= p_score_min)
          and (p_score_max is null or t.total <= p_score_max)
      ) c
    ),
    targets as (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
    ),
    items as (
      select
        t.n,
        jsonb_build_array(r.id, r.name, r.date, r.format, r.bow_type, ds.distances) as item
      from targets t
      join history_rounds(null, null, null, null, null) r on r.id = t.id
      cross join lateral (
        select coalesce(jsonb_agg(
          jsonb_build_array(d.n, d.is_marked, d.distance, d.arrows_per_end, d.total_ends, d.target_face_id, (
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            where s.distance_id = d.id
              and s.disabled_at is null
          ))
          order by d.n), '[]'::jsonb) as distances
        from (
          select dd.*, row_number() over (order by dd.position_key, dd.id) as n
          from distances dd
          where dd.round_id = r.id
            and dd.disabled_at is null
        ) d
      ) ds
    )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(o.id order by o.n) from ordered o), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i.item order by i.n) from items i), '[]'::jsonb)
  );
$$;

CREATE FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_distance" jsonb DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir,
        coalesce(p_score_direction in ('asc', 'desc'), false) or p_score_min is not null or p_score_max is not null as needs_total
    ),
    ordered as (
      select
        c.id,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.round_id, c.position_key, c.id) as n
      from (
        select
          d.id,
          r.id as round_id,
          r.created_at,
          d.position_key,
          case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
          case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances) r
        cross join lateral (
          select dd.*
          from distances dd
          where dd.round_id = r.id
            and dd.disabled_at is null
        ) d
        cross join lateral (
          select coalesce(sum(s.score_int), 0) as total
          from shots s
          where p.needs_total
            and s.distance_id = d.id
            and s.disabled_at is null
        ) t
        where p_ids is null
          and (p_score_min is null or t.total >= p_score_min)
          and (p_score_max is null or t.total <= p_score_max)
          and (p_distance is null or coalesce(
            d.is_marked
            and d.distance = (p_distance->>'distance')::bigint
            and (p_distance->>'arrows_per_end' is null or d.arrows_per_end = (p_distance->>'arrows_per_end')::bigint)
            and (p_distance->>'target_face_id' is null or d.target_face_id = (p_distance->>'target_face_id')::uuid),
            false))
      ) c
    ),
    targets as (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
    ),
    items as (
      select
        t.n,
        jsonb_build_array(r.id, r.name, r.date, r.format, r.bow_type, jsonb_build_array(
          jsonb_build_array(d.n, d.is_marked, d.distance, d.arrows_per_end, d.total_ends, d.target_face_id, (
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            where s.distance_id = d.id
              and s.disabled_at is null
          ))
        )) as item
      from targets t
      join distances x on x.id = t.id
      join history_rounds(null, null, null, null, null) r on r.id = x.round_id
      cross join lateral (
        select dd.*, row_number() over (order by dd.position_key, dd.id) as n
        from distances dd
        where dd.round_id = r.id
          and dd.disabled_at is null
      ) d
      where d.id = t.id
    )
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(o.id order by o.n) from ordered o), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i.item order by i.n) from items i), '[]'::jsonb)
  );
$$;

ALTER FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb) OWNER TO "postgres";
ALTER FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb) OWNER TO "postgres";

REVOKE EXECUTE ON FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb) TO "authenticated";
REVOKE EXECUTE ON FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb) TO "authenticated";

commit;
