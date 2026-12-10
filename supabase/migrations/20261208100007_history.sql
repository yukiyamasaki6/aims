-- 履歴の一覧と出力の読み取り。
-- 関数は所有者の権限で読み、返すラウンドの認可を関数内で行う。p_owner_ids、続きの起点、出力IDは認可の根拠にしない。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 対象のラウンド。所有者の指定は配列の誰かが所有者のラウンドに絞り、読める範囲は表の読み取りの規則(owned_round_ids、private.team_rounds)と同じ判定で絞る。ほかの関数だけが呼ぶ。
CREATE FUNCTION public.history_rounds(p_format text, p_bow_type text, p_date_from date, p_date_to date, p_distances jsonb, p_owner_ids uuid[]) RETURNS SETOF public.rounds
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select r.*
  from public.rounds r
  where r.id in (
      select ro.round_id from public.round_owners ro
      where ro.user_id = any (p_owner_ids)
    )
    and (
      r.id in (select o.id from public.owned_round_ids() o(id))
      or exists (select 1 from private.team_rounds v where v.round_id = r.id)
    )
    and r.disabled_at is null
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

REVOKE EXECUTE ON FUNCTION public.history_rounds(p_format text, p_bow_type text, p_date_from date, p_date_to date, p_distances jsonb, p_owner_ids uuid[]) FROM PUBLIC, anon, authenticated;

-- 各ラウンドに、呼び出し元が所有者かと、名前を決めた所有者の名前(所有者に加わった順。round_owners.created_at、同じなら user_id)を添える。
-- 続きがあるときは、返した最後の行の並びの値を`after`として返す。続きの取得では、端末がそれを`p_after`に送り返し、その値より後の行を返す。
CREATE FUNCTION public.rounds_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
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
      ) t
    ),
    origin as (
      select
        (p_after->>'v1')::numeric as v1,
        (p_after->>'v2')::numeric as v2,
        (p_after->>'created_at')::timestamptz as created_at,
        (p_after->>'id')::uuid as id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.id) as rn
      from candidates c, origin o
      where p_after is null
        or (c.v1, c.v2) > (o.v1, o.v2)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and c.id > o.id)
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
    'after', case when count(*) > p_limit then (
      select jsonb_build_object('v1', l.v1, 'v2', l.v2, 'created_at', l.created_at, 'id', l.id)
      from page l
      where l.rn = p_limit
    ) end
  )
  from page
  cross join lateral (
    select coalesce(jsonb_agg(
      jsonb_build_object('distance', d.distance, 'is_marked', d.is_marked, 'total', (
        select coalesce(sum(s.score_int), 0) from shots s where s.distance_id = d.id))
      order by d.position_key, d.id), '[]'::jsonb) as distances
    from distances d
    where d.round_id = page.id and d.disabled_at is null and page.rn <= p_limit
  ) ds;
$$;

REVOKE EXECUTE ON FUNCTION public.rounds_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rounds_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) TO authenticated;

-- 距離を単位にした点数の一覧。続きの扱いはrounds_listと同じである。
CREATE FUNCTION public.distances_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distance jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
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
      from p, history_rounds(p_format, p_bow_type, p_date_from, p_date_to, null, p_owner_ids) r
      join distances d on d.round_id = r.id and d.disabled_at is null
      cross join lateral (
        select coalesce(sum(s.score_int), 0) as total
        from shots s
        where s.distance_id = d.id
      ) t
      where p_distance is null or coalesce(
        d.is_marked
        and d.distance = (p_distance->>'distance')::bigint
        and (p_distance->>'target_face_id' is null or d.target_face_id = (p_distance->>'target_face_id')::uuid),
        false)
    ),
    origin as (
      select
        (p_after->>'v1')::numeric as v1,
        (p_after->>'v2')::numeric as v2,
        (p_after->>'created_at')::timestamptz as created_at,
        (p_after->>'round_id')::uuid as round_id,
        (p_after->>'position_key') collate "C" as position_key,
        (p_after->>'id')::uuid as id
    ),
    page as (
      select
        c.*,
        row_number() over (order by c.v1, c.v2, c.created_at desc, c.round_id, c.position_key, c.id) as rn
      from candidates c, origin o
      where p_after is null
        or (c.v1, c.v2) > (o.v1, o.v2)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at < o.created_at)
        or (c.v1 = o.v1 and c.v2 = o.v2 and c.created_at = o.created_at and (c.round_id, c.position_key, c.id) > (o.round_id, o.position_key, o.id))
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
    'after', case when count(*) > p_limit then (
      select jsonb_build_object('v1', l.v1, 'v2', l.v2, 'created_at', l.created_at, 'round_id', l.round_id, 'position_key', l.position_key, 'id', l.id)
      from page l
      where l.rn = p_limit
    ) end
  )
  from page;
$$;

REVOKE EXECUTE ON FUNCTION public.distances_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distance jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.distances_list(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_after jsonb, p_limit integer, p_date_from date, p_date_to date, p_distance jsonb) TO authenticated;

-- 点数一覧のCSV出力の読み取り。p_idsがnullの初回は、条件に一致する全項目のIDを画面の順に並べた"ids"と、先頭からp_limit件の"items"を返す。
-- p_idsがある続きは、指定したIDのうち今も条件に一致するものの"items"を、IDの順に返す。続きにも初回と同じ条件を渡す。
-- 項目は名前つきで、端末の出力の型(domain/round-export.ts)と同じ名前にする。射手の名前は、同じ番号の所有者の利用者から引く。
CREATE FUNCTION public.rounds_export(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_ids uuid[], p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with
    p as (
      select
        case when p_date_direction = 'asc' then 1 else -1 end as date_dir,
        case p_score_direction when 'asc' then 1 when 'desc' then -1 end as score_dir
    ),
    scope as (
      select r.id, r.date, r.created_at
      from history_rounds(p_format, p_bow_type, p_date_from, p_date_to, p_distances, p_owner_ids) r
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
        from p, scope r
        cross join lateral (
          select coalesce(sum(s.score_int), 0) as total
          from distances d
          join shots s on s.distance_id = d.id
          where p.score_dir is not null
            and d.round_id = r.id
            and d.disabled_at is null
        ) t
        where p_ids is null
      ) c
    ),
    -- 内容を作る対象。対象のラウンドに含まれるものに絞ってから、内容を作る。
    targets as materialized (
      select o.id, o.n from ordered o where o.n <= p_limit
      union all
      select u.id, u.n from unnest(p_ids) with ordinality as u(id, n)
      where u.id in (select s.id from scope s)
    ),
    items as (
      select
        t.n,
        jsonb_build_object('name', r.name, 'roundDate', r.date, 'format', r.format, 'bowType', r.bow_type, 'distances', ds.distances) as item
      from targets t
      join rounds r on r.id = t.id
      cross join lateral (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'number', d.n, 'isMarked', d.is_marked, 'distance', d.distance,
            'arrowsPerEnd', d.arrows_per_end, 'totalEnds', d.total_ends, 'targetFaceId', d.target_face_id,
            'shots', (
              select coalesce(jsonb_agg(
                jsonb_build_object(
                  'endNumber', s.end_number, 'shotNumber', s.shot_number, 'scoreStr', s.score_str, 'scoreInt', s.score_int,
                  'shooterNumber', s.shooter_number, 'shooterName', n.name)
                order by s.end_number, s.shot_number), '[]'::jsonb)
              from shots s
              left join (
                select ro.shooter_number, u.name
                from round_owners ro
                join users u on u.id = ro.user_id
                where ro.round_id = r.id
              ) n on n.shooter_number = s.shooter_number
              where s.distance_id = d.id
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

REVOKE EXECUTE ON FUNCTION public.rounds_export(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_ids uuid[], p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rounds_export(p_owner_ids uuid[], p_date_direction text, p_score_direction text, p_format text, p_bow_type text, p_ids uuid[], p_limit integer, p_date_from date, p_date_to date, p_distances jsonb) TO authenticated;

commit;
