-- 書き戻しのトランザクションの中で、確定の前に読む(recovery/procedures/04_repair.md の5の規則)。
-- 書き戻しのSQLは、追加するラウンド、距離、矢の行に updated_at を書かない(5の規則4)。書き戻した行は、updated_at がトランザクションの開始以後であることで見分ける。
-- 項目ごとに NOTICE で判定を出し、不合格があれば例外にして、トランザクションを確定できなくする。
-- このファイルは読むだけで、書き込まない。
do $$
declare
  bad bigint;
  total bigint := 0;
  entry record;
begin
  -- このトランザクションで作成か変更したラウンド、距離、矢の行ごとに、同じ対象の、このトランザクションで足した変更履歴があること。
  for entry in
    select * from (values
      ('public.rounds r',
        'select 1 from public.round_events e where e.round_id = r.id'),
      ('public.distances r',
        'select 1 from public.distance_events e where e.distance_id = r.id'),
      ('public.shots r',
        'select 1 from public.shot_events e where (e.distance_id, e.end_number, e.shot_number) = (r.distance_id, r.end_number, r.shot_number)')
    ) as v (source, history)
  loop
    execute format(
      'select count(*) from %s where r.updated_at >= transaction_timestamp() and not exists (%s and e.created_at >= transaction_timestamp())',
      entry.source, entry.history
    ) into bad;
    total := total + bad;
  end loop;
  if total = 0 then
    raise notice '合格: 変えた行の変更履歴: 作成か変更した行のすべてに、このトランザクションで足した変更履歴がある';
  else
    raise notice '不合格: 変えた行の変更履歴: 変更履歴のない行が % 件あります', total;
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
