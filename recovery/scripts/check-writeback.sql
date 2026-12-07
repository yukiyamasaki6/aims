-- 書き戻しのトランザクションの中で、確定の前に読む(recovery/procedures/04_repair.md の5の規則)。
-- 範囲のラウンドの一時表 writeback_rounds (round_id uuid) が要る。
-- 項目ごとに NOTICE で判定を出し、不合格か判定できないがあれば例外にして、トランザクションを確定できなくする。
-- このファイルは読むだけで、書き込まない。
do $$
declare
  bad bigint;
  total bigint := 0;
  undetermined boolean := false;
  entry record;
begin
  if to_regclass('pg_temp.writeback_rounds') is null then
    raise notice '判定できない: revisionと変更履歴の最大: 範囲の一時表 writeback_rounds がありません';
    raise notice '判定できない: 所有者のいないラウンドと管理者のいないチーム: 範囲の一時表 writeback_rounds がありません';
    raise exception '書き戻しの確かめを判定できません。確定しません';
  end if;
  -- revisionが、その対象の変更履歴のrevisionの最大と等しいこと。
  for entry in
    select * from (values
      ('rounds', 'public.rounds r', 'r.id in (select round_id from pg_temp.writeback_rounds)',
        'select max(e.revision) from public.round_events e where e.round_id = r.id'),
      ('distances', 'public.distances r', 'r.round_id in (select round_id from pg_temp.writeback_rounds)',
        'select max(e.revision) from public.distance_events e where e.distance_id = r.id'),
      ('shots', 'public.shots r', 'r.round_id in (select round_id from pg_temp.writeback_rounds)',
        'select max(e.revision) from public.shot_events e where (e.distance_id, e.end_number, e.shot_number) = (r.distance_id, r.end_number, r.shot_number)')
    ) as v (name, source, condition, latest)
  loop
    execute format('select count(*) from %s where (%s) and r.revision is distinct from (%s)', entry.source, entry.condition, entry.latest) into bad;
    total := total + bad;
  end loop;
  if total = 0 then
    raise notice '合格: revisionと変更履歴の最大: 範囲の行の revision が変更履歴の最大と等しい';
  else
    raise notice '不合格: revisionと変更履歴の最大: 等しくない行が % 件あります', total;
  end if;
  -- 所有者のいないラウンドと管理者のいないチームが、DB全体で無いこと。
  select (select count(*) from public.rounds r where not exists (select 1 from public.round_owners o where o.round_id = r.id))
    + (select count(*) from public.teams t where not exists (select 1 from public.team_members m where m.team_id = t.id and m.role = 'admin'))
  into bad;
  if bad = 0 then
    raise notice '合格: 所有者のいないラウンドと管理者のいないチーム: 0件';
  else
    raise notice '不合格: 所有者のいないラウンドと管理者のいないチーム: % 件あります', bad;
  end if;
  if total + bad > 0 then
    raise exception '書き戻しの確かめが不合格です。確定しません';
  end if;
end;
$$;
