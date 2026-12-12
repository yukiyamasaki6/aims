-- ラウンドの分離(現在の内容を自分だけのラウンドに複製して、元のラウンドから抜ける)。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 削除されていない距離と矢を、新しいラウンドの作成として記録して複製し、leave_roundで元のラウンドから外れる。
-- 元のラウンドの行を排他ロックし、複製の間の変更を待たせる。失敗はすべて例外で、全体を取り消す(唯一の所有者はコミットの時点で拒否する)。
-- 再実行は、呼び出し元がもう元の所有者でないため拒否する。
CREATE FUNCTION public.split_round(p_round_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_round public.rounds;
  v_new_round_id uuid := gen_random_uuid();
  v_shooter_number bigint;
begin
  perform 1 from public.users where id = auth.uid() for key share;

  select * into v_round from public.rounds where id = p_round_id for update;

  if not public.is_round_editor(p_round_id) then
    raise exception 'split_round_forbidden' using errcode = 'PT403';
  end if;

  insert into public.round_events (event_id, round_id, type, author_id, name, date, format, bow_type)
  values (gen_random_uuid(), v_new_round_id, 'CREATED', auth.uid(), v_round.name, v_round.date, v_round.format, v_round.bow_type);
  if v_round.status = 'completed' then
    insert into public.round_events (event_id, round_id, type, author_id, set_fields, status)
    values (gen_random_uuid(), v_new_round_id, 'UPDATED', auth.uid(), array['status'], v_round.status);
  end if;

  insert into public.rounds (id, name, date, format, bow_type, status, created_at)
  values (v_new_round_id, v_round.name, v_round.date, v_round.format, v_round.bow_type, v_round.status, v_round.created_at);

  select shooter_number into v_shooter_number
  from public.round_owners where round_id = p_round_id and user_id = auth.uid();
  insert into public.round_owners (round_id, user_id, shooter_number)
  values (v_new_round_id, auth.uid(), v_shooter_number);
  insert into public.round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (v_new_round_id, auth.uid(), auth.uid(), 'ADDED', v_shooter_number);

  -- 距離の並び順の値は、今の表示順で振り直す(a、b、…、z、za)。同じ値の距離はIDの順に並ぶため、IDを振り直すと順が変わりうる。
  with source as materialized (
    select
      d.id as old_id,
      gen_random_uuid() as new_id,
      row_number() over (order by d.position_key, d.id) as n,
      d.distance, d.is_marked, d.total_ends, d.arrows_per_end, d.target_face_id
    from public.distances d
    where d.round_id = p_round_id and d.disabled_at is null
  ),
  copies as materialized (
    select
      s.*,
      repeat('z', ((s.n - 1) / 26)::integer) || chr(97 + ((s.n - 1) % 26)::integer) as position_key
    from source s
  ),
  new_distances as (
    insert into public.distances (id, round_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id)
    select c.new_id, v_new_round_id, c.position_key, c.distance, c.is_marked, c.total_ends, c.arrows_per_end, c.target_face_id
    from copies c
  ),
  new_distance_events as (
    insert into public.distance_events (event_id, round_id, distance_id, type, author_id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id)
    select gen_random_uuid(), v_new_round_id, c.new_id, 'CREATED', auth.uid(), c.position_key, c.distance, c.is_marked, c.total_ends, c.arrows_per_end, c.target_face_id
    from copies c
    order by c.n
  ),
  new_shots as (
    insert into public.shots (round_id, distance_id, end_number, shot_number, shooter_number, score_str, score_int)
    select v_new_round_id, c.new_id, s.end_number, s.shot_number, s.shooter_number, s.score_str, s.score_int
    from copies c
    join public.shots s on s.distance_id = c.old_id
    returning distance_id, end_number, shot_number, shooter_number, score_str, score_int
  )
  insert into public.shot_events (event_id, round_id, distance_id, end_number, shot_number, type, author_id, shooter_number, score_str, score_int, set_fields)
  select gen_random_uuid(), v_new_round_id, s.distance_id, s.end_number, s.shot_number, 'RECORDED', auth.uid(), s.shooter_number, s.score_str, s.score_int, array['score', 'shooter_number']
  from new_shots s;

  perform public.leave_round(p_round_id);
  return v_new_round_id;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.split_round(p_round_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.split_round(p_round_id uuid) TO authenticated;

commit;
