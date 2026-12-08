begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- プリセットの保存の、距離の上限の検査を表のCHECK制約(preset_distances_*_max)だけに任せる(docs/features/rounds/preset/design.md)。
-- 関数の先頭の検査は同じ上限を同じ入力で拒否するだけで、拒否の結果は変わらない(エラーコードだけがPT422から23514になる)。
CREATE OR REPLACE FUNCTION public.save_round_as_preset(p_name text, p_format text, p_bow_type text, p_distances jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_preset_id uuid;
begin
  insert into preset_rounds (owner_id, name, format, bow_type)
  values (auth.uid(), p_name, p_format, p_bow_type)
  returning id into v_preset_id;

  insert into preset_distances (
    preset_id, position_key, distance, total_ends, arrows_per_end, target_face_id, is_marked
  )
  select
    v_preset_id,
    distance_input ->> 'position_key',
    (distance_input ->> 'distance')::bigint,
    (distance_input ->> 'total_ends')::bigint,
    (distance_input ->> 'arrows_per_end')::bigint,
    (distance_input ->> 'target_face_id')::uuid,
    (distance_input ->> 'is_marked')::boolean
  from jsonb_array_elements(p_distances) as distance_input;

  return v_preset_id;
end;
$function$;

-- 上限の判定の関数を呼ぶのは、SECURITY DEFINERのRPCの中だけになった。
REVOKE EXECUTE ON FUNCTION public.distance_config_over_limit(numeric, numeric, numeric) FROM authenticated;

commit;
