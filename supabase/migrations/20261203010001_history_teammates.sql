begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 読める範囲。自分が所有者のラウンドと、所有者の誰かと自分が同じチームにいるラウンドを読める。条件は2つの関数で同じにする。
CREATE OR REPLACE FUNCTION "public"."readable_round_ids"() RETURNS SETOF uuid
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select ru.round_id from public.round_owners ru where ru.user_id = auth.uid()
  union
  select ro.round_id
  from public.team_members my_team
  join public.team_members mate on mate.team_id = my_team.team_id
  join public.round_owners ro on ro.user_id = mate.user_id
  where my_team.user_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION "public"."can_read_round"("target_round_id" uuid) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1 from public.round_owners ru
    where ru.round_id = target_round_id and ru.user_id = auth.uid()
  ) or exists (
    select 1
    from public.round_owners ro
    join public.team_members owner_team on owner_team.user_id = ro.user_id
    join public.team_members my_team
      on my_team.team_id = owner_team.team_id and my_team.user_id = auth.uid()
    where ro.round_id = target_round_id
  );
$$;


-- 引数が変わる関数は、旧い署名を消してから作る。
DROP FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb");
DROP FUNCTION "public"."rounds_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb);
DROP FUNCTION "public"."distances_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb);
DROP FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb);
DROP FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb);
DROP FUNCTION "public"."owned_round_ids"();

-- 履歴の対象は、読めるラウンドのIDから引く。所有者の指定は、配列の誰かが所有者のラウンドに絞る。
CREATE FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb", "p_owner_ids" uuid[]) RETURNS SETOF "public"."rounds"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    AS $$
  select r.*
  from public.readable_round_ids() as readable(id)
  join public.rounds r on r.id = readable.id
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
    ), false))
    and (p_owner_ids is null or exists (
      select 1 from public.round_owners ro
      where ro.round_id = r.id and ro.user_id = any (p_owner_ids)));
$$;

-- 各ラウンドに、呼び出し元が所有者かと、名前を決めた所有者の名前(所有者に加わった順。round_owners.created_at、同じなら user_id)を添える。
CREATE FUNCTION "public"."rounds_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    candidates as (
      select
        r.id,
        r.name,
        r.date,
        r.format,
        r.bow_type,
        r.created_at,
        t.total,
        case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
      cross join lateral (
        select coalesce(sum(s.score_int), 0) as total
        from distances d
        join shots s on s.distance_id = d.id
        where d.round_id = r.id
          and d.disabled_at is null
          and s.disabled_at is null
      ) t
      where (p_score_min is null or t.total >= p_score_min)
        and (p_score_max is null or t.total <= p_score_max)
    ),
    origin as (
      select
        r.id,
        r.date,
        r.created_at,
        case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, rounds r
      cross join lateral (
        select coalesce(sum(s.score_int), 0) as total
        from distances d
        join shots s on s.distance_id = d.id
        where d.round_id = r.id
          and d.disabled_at is null
          and s.disabled_at is null
      ) t
      where r.id = p_after_id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as rn
      from candidates c
      left join origin o on true
      where p_after_id is null
        or (
          o.id is not null
          and (
            (c.v1, c.v2) > (o.v1, o.v2)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.id > o.id)
          )
        )
      order by rn
      limit p_limit + 1
    )
  select jsonb_build_object(
    'rounds', coalesce(
      jsonb_agg(
        jsonb_build_object('id', page.id, 'name', page.name, 'date', page.date, 'format', page.format, 'bow_type', page.bow_type, 'total', page.total, 'distances', ds.distances,
          'owned', exists (select 1 from round_owners ro where ro.round_id = page.id and ro.user_id = auth.uid()),
          'owner_names', (select coalesce(jsonb_agg(u.name order by ro.created_at, ro.user_id), '[]'::jsonb)
            from round_owners ro join users u on u.id = ro.user_id
            where ro.round_id = page.id and u.name is not null))
        order by page.rn
      ) filter (where page.rn <= p_limit),
      '[]'::jsonb
    ),
    'has_more', count(*) > p_limit
  )
  from page
  cross join lateral (
    select coalesce(jsonb_agg(
      jsonb_build_object('distance', d.distance, 'is_marked', d.is_marked, 'total', (
        select coalesce(sum(s.score_int), 0) from shots s where s.distance_id = d.id and s.disabled_at is null))
      order by d.position_key, d.id), '[]'::jsonb) as distances
    from distances d
    where d.round_id = page.id and d.disabled_at is null and page.rn <= p_limit
  ) ds;
$$;

CREATE FUNCTION "public"."distances_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_distance" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY INVOKER
    SET "search_path" TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    candidates as (
      select
        d.id,
        r.id as round_id,
        r.name,
        r.date,
        r.format,
        r.bow_type,
        r.created_at,
        d.position_key,
        d.distance,
        d.is_marked,
        t.total,
        case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
      cross join lateral (
        select dd.*
        from distances dd
        where dd.round_id = r.id
          and dd.disabled_at is null
      ) d
      cross join lateral (
        select coalesce(sum(s.score_int), 0) as total
        from shots s
        where s.distance_id = d.id
          and s.disabled_at is null
      ) t
      where (p_score_min is null or t.total >= p_score_min)
        and (p_score_max is null or t.total <= p_score_max)
        and (p_distance is null or coalesce(
          d.is_marked
          and d.distance = (p_distance->>'distance')::bigint
          and (p_distance->>'arrows_per_end' is null or d.arrows_per_end = (p_distance->>'arrows_per_end')::bigint)
          and (p_distance->>'target_face_id' is null or d.target_face_id = (p_distance->>'target_face_id')::uuid),
          false))
    ),
    origin as (
      select
        d.id,
        d.position_key,
        r.id as round_id,
        r.date,
        r.created_at,
        case when p.score_dir is not null then t.total * p.score_dir else (r.date - date '2000-01-01')::numeric * p.date_dir end as v1,
        case when p.score_dir is not null then (r.date - date '2000-01-01')::numeric * p.date_dir else 0 end as v2
      from p, distances d
      join rounds r on r.id = d.round_id
      cross join lateral (
        select coalesce(sum(s.score_int), 0) as total
        from shots s
        where s.distance_id = d.id
          and s.disabled_at is null
      ) t
      where d.id = p_after_id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.round_id, c.position_key, c.id) as rn
      from candidates c
      left join origin o on true
      where p_after_id is null
        or (
          o.id is not null
          and (
            (c.v1, c.v2) > (o.v1, o.v2)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.round_id > o.round_id)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.round_id = o.round_id and c.position_key > o.position_key)
            or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.round_id = o.round_id and c.position_key = o.position_key and c.id > o.id)
          )
        )
      order by rn
      limit p_limit + 1
    )
  select jsonb_build_object(
    'distances', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'round_id', round_id,
          'name', name,
          'date', date,
          'format', format,
          'bow_type', bow_type,
          'distance', distance,
          'is_marked', is_marked,
          'total', total,
          'owner_names', (select coalesce(jsonb_agg(u.name order by ro.created_at, ro.user_id), '[]'::jsonb)
            from round_owners ro join users u on u.id = ro.user_id
            where ro.round_id = page.round_id and u.name is not null)
        )
        order by rn
      ) filter (where rn <= p_limit),
      '[]'::jsonb
    ),
    'has_more', count(*) > p_limit
  )
  from page;
$$;

-- 矢は [エンド, マス番号, 素点, 点数, 射手の番号, 射手の名前] である。名前は、番号と名前の組をラウンドごとに1回だけ引いて結ぶ。
CREATE FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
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
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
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
      join history_rounds(null, null, null, null, null, null) r on r.id = t.id
      cross join lateral (
        select coalesce(jsonb_agg(
          jsonb_build_array(d.n, d.is_marked, d.distance, d.arrows_per_end, d.total_ends, d.target_face_id, (
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int, s.shooter_number, n.name) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            left join (
              select rs.shooter_number, u.name
              from round_shooters rs
              left join users u on u.id = rs.user_id
              where rs.round_id = r.id
            ) n on n.shooter_number = s.shooter_number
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

CREATE FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date" DEFAULT NULL, "p_date_to" "date" DEFAULT NULL, "p_score_min" bigint DEFAULT NULL, "p_score_max" bigint DEFAULT NULL, "p_distances" jsonb DEFAULT NULL, "p_distance" jsonb DEFAULT NULL, "p_owner_ids" uuid[] DEFAULT NULL) RETURNS "jsonb"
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
        from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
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
            select coalesce(jsonb_agg(jsonb_build_array(s.end_number, s.shot_number, s.score_str, s.score_int, s.shooter_number, n.name) order by s.end_number, s.shot_number), '[]'::jsonb)
            from shots s
            left join (
              select rs.shooter_number, u.name
              from round_shooters rs
              left join users u on u.id = rs.user_id
              where rs.round_id = r.id
            ) n on n.shooter_number = s.shooter_number
            where s.distance_id = d.id
              and s.disabled_at is null
          ))
        )) as item
      from targets t
      join distances x on x.id = t.id
      join history_rounds(null, null, null, null, null, null) r on r.id = x.round_id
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

ALTER FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb", "p_owner_ids" uuid[]) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb", "p_owner_ids" uuid[]) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."history_rounds"("p_format" "text", "p_bow_type" "text", "p_date_from" "date", "p_date_to" "date", "p_distances" "jsonb", "p_owner_ids" uuid[]) TO "authenticated";

ALTER FUNCTION "public"."rounds_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."rounds_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."rounds_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) TO "authenticated";

ALTER FUNCTION "public"."distances_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."distances_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."distances_list"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_after_id" "uuid", "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) TO "authenticated";

ALTER FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."rounds_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_owner_ids" uuid[]) TO "authenticated";

ALTER FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."distances_export"("p_date_direction" "text", "p_score_direction" "text", "p_format" "text", "p_bow_type" "text", "p_ids" "uuid"[], "p_limit" integer, "p_date_from" "date", "p_date_to" "date", "p_score_min" bigint, "p_score_max" bigint, "p_distances" jsonb, "p_distance" jsonb, "p_owner_ids" uuid[]) TO "authenticated";

commit;
