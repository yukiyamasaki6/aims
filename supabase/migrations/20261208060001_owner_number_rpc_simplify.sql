begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- set_round_owner_numberから、画面の結果が変わらない検査を除く(docs/features/rounds/shooters/design.md)。
-- 番号はintegerで受け、型の検査はAPIの層に任せる。範囲外の番号は表の制約(round_owners_shooter_number_range)が拒否する。
-- ラウンドIDのnullは「ラウンドが無い」、利用者IDのnullは「対象が所有者でない」になる。

DROP FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" jsonb);

CREATE FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" integer) RETURNS jsonb
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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

ALTER FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" integer) OWNER TO "postgres";
REVOKE EXECUTE ON FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" integer) FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."set_round_owner_number"("p_round_id" uuid, "p_user_id" uuid, "p_shooter_number" integer) TO "authenticated";

commit;
