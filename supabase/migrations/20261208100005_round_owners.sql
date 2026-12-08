-- ラウンドの共同所有(所有者の追加と取り消し、射手の番号、離脱)と、その変更の履歴。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- 所有者の変更履歴。追加、追加の取り消し、番号の変更、離脱、アカウント削除を、操作の後の番号とともに記録する。
-- 書き込みのRPCは、ラウンドの行を排他ロックしてから追記する。seqは追記のときに振られるので、同じラウンドの履歴のseqは確定の順に並ぶ。追加を取り消せる人の判定はこの順を前提にする。
CREATE TABLE public.round_owner_events (
    event_id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    user_id uuid NOT NULL,
    author_id uuid NOT NULL,
    type text NOT NULL,
    -- 射手の番号は1〜4に制約され、integerで足りる。
    -- squawk-ignore prefer-bigint-over-int
    shooter_number integer,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    CONSTRAINT round_owner_events_shooter_number_range CHECK ((shooter_number >= 1) AND (shooter_number <= 4)),
    CONSTRAINT round_owner_events_type_check CHECK (type IN ('ADDED', 'NUMBER_CHANGED', 'LEFT', 'ACCOUNT_DELETED', 'ADD_CANCELLED')),
    CONSTRAINT round_owner_events_pkey PRIMARY KEY (event_id),
    CONSTRAINT round_owner_events_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id),
    CONSTRAINT round_owner_events_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id),
    CONSTRAINT round_owner_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);

CREATE INDEX round_owner_events_round_id_idx ON public.round_owner_events USING btree (round_id);

CREATE TRIGGER set_round_owner_events_updated_at BEFORE UPDATE ON public.round_owner_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.round_owner_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.round_owner_events TO authenticated;

-- 呼び出し元が追加した、呼び出し元以外の今の所有者と、その追加の日時。今の所有は、最後の追加の履歴が作る。
-- 最後の追加はseqで選ぶ。created_atは15分の期限の起点として返す。
CREATE FUNCTION public.own_round_owner_additions(p_round_id uuid) RETURNS TABLE(user_id uuid, added_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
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

REVOKE EXECUTE ON FUNCTION public.own_round_owner_additions(p_round_id uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 所有者を加える。加える時点で、呼び出し元と同じチームのメンバーだけを加えられる。
CREATE FUNCTION public.add_round_owner(p_round_id uuid, p_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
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
    raise exception 'round_owner_add_forbidden' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;
  if exists (select 1 from round_owners where round_id = p_round_id and user_id = p_user_id) then
    return jsonb_build_object('applied', true, 'reason', null::text);
  end if;
  if not exists (
    select 1
    from team_members mine
    join team_members theirs on theirs.team_id = mine.team_id
    where mine.user_id = auth.uid() and theirs.user_id = p_user_id
  ) then
    raise exception 'round_owner_not_teammate' using errcode = 'PT403';
  end if;

  insert into round_owners (round_id, user_id) values (p_round_id, p_user_id);
  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, p_user_id, auth.uid(), 'ADDED');

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.add_round_owner(p_round_id uuid, p_user_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_round_owner(p_round_id uuid, p_user_id uuid) TO authenticated;

-- 所有者の追加の取り消し。追加した本人が、追加から15分以内に限り、対象を所有者から外す。矢はその番号のまま残る。
CREATE FUNCTION public.cancel_round_owner_addition(p_round_id uuid, p_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_round_disabled_at timestamptz;
  v_added_at timestamptz;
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
    raise exception 'round_owner_addition_cancel_forbidden' using errcode = 'PT403';
  end if;
  if v_round_disabled_at is not null then
    return jsonb_build_object('applied', false, 'reason', 'DISABLED');
  end if;
  if not exists (select 1 from round_owners where round_id = p_round_id and user_id = p_user_id) then
    return jsonb_build_object('applied', false, 'reason', 'NOT_OWNER');
  end if;

  select a.added_at into v_added_at
  from own_round_owner_additions(p_round_id) a
  where a.user_id = p_user_id;

  if v_added_at is null then
    return jsonb_build_object('applied', false, 'reason', 'NOT_ADDER');
  end if;
  if v_added_at < clock_timestamp() - interval '15 minutes' then
    return jsonb_build_object('applied', false, 'reason', 'EXPIRED');
  end if;

  delete from round_owners where round_id = p_round_id and user_id = p_user_id;
  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, p_user_id, auth.uid(), 'ADD_CANCELLED');

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.cancel_round_owner_addition(p_round_id uuid, p_user_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_round_owner_addition(p_round_id uuid, p_user_id uuid) TO authenticated;

-- 呼び出し元が今、追加を取り消せる所有者。追加から15分以内に限る。呼び出し元がラウンドの所有者でなければ空。
CREATE FUNCTION public.cancellable_round_owner_ids(p_round_id uuid) RETURNS uuid[]
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(array_agg(a.user_id), '{}')
  from own_round_owner_additions(p_round_id) a
  where is_round_editor(p_round_id) and a.added_at >= clock_timestamp() - interval '15 minutes';
$$;

REVOKE EXECUTE ON FUNCTION public.cancellable_round_owner_ids(p_round_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancellable_round_owner_ids(p_round_id uuid) TO authenticated;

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
    raise exception 'round_leave_forbidden' using errcode = 'PT403';
  end if;

  insert into round_owner_events (round_id, user_id, author_id, type)
  values (p_round_id, auth.uid(), auth.uid(), 'LEFT');

  delete from round_owners where round_id = p_round_id and user_id = auth.uid();

  return jsonb_build_object('applied', true, 'reason', null::text);
end;
$$;

REVOKE EXECUTE ON FUNCTION public.leave_round(p_round_id uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_round(p_round_id uuid) TO authenticated;

-- 射手の番号の変更。番号がnullなら外す。別の所有者が持つ番号を指定すると、その所有者の番号は外れる。
-- 引数に既定値は持たせない(省略で番号が外れないようにする)。同じ番号の指定は何もしないため、操作のIDを持たない。
-- 範囲外の番号は表の制約(round_owners_shooter_number_range)が拒否する。
CREATE FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_current_number integer;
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
    raise exception 'shooter_number_change_forbidden' using errcode = 'PT403';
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

REVOKE EXECUTE ON FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_round_owner_number(p_round_id uuid, p_user_id uuid, p_shooter_number integer) TO authenticated;

CREATE POLICY select_if_readable ON public.round_owner_events FOR SELECT TO authenticated
    USING (
        round_id IN (SELECT o.id FROM public.owned_round_ids() o(id))
        OR EXISTS (SELECT 1 FROM private.team_rounds v WHERE v.round_id = round_owner_events.round_id)
    );

commit;
