-- ラウンドの共同所有(招待コードでの参加、射手の番号、離脱、記録を複製しての離脱)と、その変更の履歴。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 所有者の変更履歴。追加、番号の変更、離脱、アカウント削除を、操作の後の番号とともに記録する。
-- 番号の変更と離脱のRPCは、ラウンドの行を排他ロックしてから追記する。参加(join_round)はラウンドの行をロックしない。seqは追記のときに振られるので、履歴の並びはseqの順である。
CREATE TABLE public.round_owner_events (
    event_id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    user_id uuid NOT NULL,
    author_id uuid NOT NULL,
    type text NOT NULL,
    shooter_number bigint,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    CONSTRAINT round_owner_events_shooter_number_range CHECK ((shooter_number >= 1) AND (shooter_number <= 4)),
    CONSTRAINT round_owner_events_type_check CHECK (type IN ('ADDED', 'NUMBER_CHANGED', 'LEFT', 'ACCOUNT_DELETED')),
    CONSTRAINT round_owner_events_pkey PRIMARY KEY (event_id),
    CONSTRAINT round_owner_events_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id),
    CONSTRAINT round_owner_events_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id),
    CONSTRAINT round_owner_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);

CREATE INDEX round_owner_events_round_id_idx ON public.round_owner_events USING btree (round_id);

CREATE TRIGGER set_round_owner_events_updated_at BEFORE UPDATE ON public.round_owner_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.round_owner_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.round_owner_events TO authenticated;

-- ラウンドから外れる。記録してから所有者の行を削除する。ほかに所有者がいなければ、所有者の検査が拒否し、記録も残らない。
CREATE FUNCTION public.leave_round(p_round_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform 1 from users where id = auth.uid() for key share;

  perform 1 from rounds where id = p_round_id for update;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'MISSING');
  end if;

  if not is_round_editor(p_round_id) then
    raise exception 'leave_round_forbidden' using errcode = 'PT403';
  end if;

  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, auth.uid(), auth.uid(), 'LEFT');

  delete from round_owners where round_id = p_round_id and user_id = auth.uid();

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.leave_round(p_round_id uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_round(p_round_id uuid) TO authenticated;

-- ラウンドの分離(現在の内容を自分だけのラウンドに複製して、元のラウンドから抜ける)。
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

-- 射手の番号の変更。番号がnullなら外す。別の所有者が持つ番号を指定すると、その所有者の番号は外れる。
-- 引数に既定値は持たせない(省略で番号が外れないようにする)。同じ番号の指定は何もしないため、操作のIDを持たない。
-- 範囲外の番号は表の制約(round_owners_shooter_number_range)が拒否する。
CREATE FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_current_number bigint;
  v_previous_user_id uuid;
  v_round_disabled_at timestamptz;
begin
  perform 1 from users where id = auth.uid() for key share;

  select disabled_at into v_round_disabled_at
  from rounds
  where id = p_round_id
  for update;

  if not found then
    return jsonb_build_object('applied', false, 'reason', 'MISSING');
  end if;
  if not is_round_editor(p_round_id) then
    raise exception 'set_round_owner_number_forbidden' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;

  select shooter_number into v_current_number
  from round_owners
  where round_id = p_round_id and user_id = p_user_id;
  if not found then
    return jsonb_build_object('applied', false, 'reason', 'NOT_OWNER');
  end if;
  if v_current_number is not distinct from p_shooter_number then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;

  -- 指定の番号を持つ別の所有者から、先に番号を外す。番号の指定がnullなら、当たる行は無い。
  update round_owners set shooter_number = null
  where round_id = p_round_id and shooter_number = p_shooter_number
  returning user_id into v_previous_user_id;
  if found then
    insert into round_owner_events (round_id, user_id, author_id, type)
    values (p_round_id, v_previous_user_id, auth.uid(), 'NUMBER_CHANGED');
  end if;

  update round_owners set shooter_number = p_shooter_number
  where round_id = p_round_id and user_id = p_user_id;
  insert into round_owner_events (round_id, user_id, author_id, type, shooter_number)
  values (p_round_id, p_user_id, auth.uid(), 'NUMBER_CHANGED', p_shooter_number);

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number bigint) TO authenticated;

-- ラウンドの招待コード。
create table public.round_invites (
  round_id uuid primary key references public.rounds(id) on delete cascade,
  code text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_round_invites_updated_at before update on public.round_invites
  for each row execute function public.set_updated_at();
alter table public.round_invites enable row level security;
grant select on public.round_invites to authenticated;
create policy select_if_owner on public.round_invites for select to authenticated
  using (round_id in (select o.id from public.owned_round_ids() o(id)) and expires_at > now());

-- 発行。有効期間は秒数で受け、期限はサーバーの時刻から決める。秒数の範囲は確かめない(選択肢は画面だけが持つ)。
-- 期限切れの行は消してから入れる。期限内の行があれば、主キーの違反(23505)で失敗する。戻り値は、発行したコードと期限の1行である。
create function public.issue_round_invite_code(p_round_id uuid, p_valid_seconds integer) returns table (code text, expires_at timestamptz)
language plpgsql security definer set search_path to '' as $$
declare v_code text; v_expires_at timestamptz := now() + make_interval(secs => p_valid_seconds);
begin
  if not public.is_round_editor(p_round_id) then
    raise exception 'issue_round_invite_code_forbidden' using errcode = 'PT403';
  end if;
  if not exists (select 1 from public.users where id = auth.uid() and name is not null) then
    raise exception 'round_invite_issuer_unnamed' using errcode = 'PT409';
  end if;
  delete from public.round_invites i where i.round_id = p_round_id and i.expires_at <= now();
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', get_byte(extensions.gen_random_bytes(1), 0) % 32 + 1, 1), '')
    into v_code from generate_series(1, 12);
  insert into public.round_invites (round_id, code, expires_at)
    values (p_round_id, v_code, v_expires_at);
  return query select v_code, v_expires_at;
end;
$$;

create function public.delete_round_invite_code(p_round_id uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.is_round_editor(p_round_id) then
    raise exception 'delete_round_invite_code_forbidden' using errcode = 'PT403';
  end if;
  delete from public.round_invites where round_id = p_round_id;
end;
$$;

-- 参加。1つの文でコード・期限・未削除を照合する。
create function public.join_round(p_invite_code text) returns uuid
language plpgsql security definer set search_path to '' as $$
declare v_round_id uuid;
begin
  if not exists (select 1 from public.users u where u.id = auth.uid() and u.name is not null) then
    raise exception 'round_joiner_unnamed' using errcode = 'PT409';
  end if;
  select i.round_id into v_round_id
    from public.round_invites i join public.rounds r on r.id = i.round_id
    where i.code = p_invite_code and i.expires_at > now() and r.disabled_at is null;
  if not found then raise exception 'round_invite_code_unmatched' using errcode = 'PT409'; end if;
  insert into public.round_owners (round_id, user_id) values (v_round_id, auth.uid())
    on conflict (round_id, user_id) do nothing;
  if found then
    insert into public.round_owner_events (round_id, user_id, author_id, type)
      values (v_round_id, auth.uid(), auth.uid(), 'ADDED');
  end if;
  return v_round_id;
end;
$$;

-- 参加の前の確認。招待コードの持ち主へ、対象を見分ける情報だけを返し、閲覧の権限は増やさない。
create function public.lookup_round_invite(p_invite_code text) returns table (name text, date date, owner_names text[])
language plpgsql stable security definer set search_path to '' as $$
begin
  return query
    select r.name, r.date, array(
      select u.name from public.round_owners ro join public.users u on u.id = ro.user_id
      where ro.round_id = r.id
      order by ro.created_at, ro.user_id
    )
    from public.round_invites i join public.rounds r on r.id = i.round_id
    where i.code = p_invite_code and i.expires_at > now() and r.disabled_at is null;
  if not found then raise exception 'round_invite_code_unmatched' using errcode = 'PT409'; end if;
end;
$$;

REVOKE EXECUTE ON FUNCTION public.issue_round_invite_code(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_round_invite_code(uuid, integer) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_round_invite_code(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_round_invite_code(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.join_round(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.join_round(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.lookup_round_invite(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_round_invite(text) TO authenticated;

CREATE POLICY select_if_readable ON public.round_owner_events FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = round_owner_events.round_id)
    );

commit;
