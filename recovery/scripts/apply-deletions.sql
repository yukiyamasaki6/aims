-- 削除の記録にある利用者を、削除の後の状態へ戻す(recovery/mechanism.md)。
-- restore-db.shが、データを入れて確かめた後に、トリガーを通常に戻した同じトランザクションで読み込む。
-- 前提: pg_temp.restore_inputに、削除の記録の利用者IDの一覧(deletion_ids)がある。
--
-- 取得の版のpurge_accountは、チームの唯一の管理者を削除できず、復元全体が止まるため、呼ぶ前にチームの管理者を解決する。
-- 管理者が削除の記録の利用者だけのチームは、記録に無いメンバーのうち参加が最も早い人(同じならuser_idの小さい人)を管理者にし、
-- そのメンバーがいなければ削除する。この規則は取得の版によらず同じで、ラウンドなどほかの扱いは取得の版のpurge_accountに従う。
-- 生きている利用者の操作の規則(delete_accountとpurge_account)は変えないため、migrationに置かない。

do $$
declare
  v_deletion_ids uuid[];
  v_team_ids uuid[];
  v_user_id uuid;
  v_count bigint;
begin
  select i.deletion_ids into v_deletion_ids from pg_temp.restore_input i;

  select array_agg(administered.team_id)
  into v_team_ids
  from (
    select tm.team_id
    from public.team_members tm
    where tm.role = 'admin'
    group by tm.team_id
    having bool_and(tm.user_id = any (v_deletion_ids))
  ) as administered;

  update public.team_members
  set role = 'admin'
  where (team_id, user_id) in (
    select distinct on (tm.team_id) tm.team_id, tm.user_id
    from public.team_members tm
    where tm.team_id = any (v_team_ids) and tm.user_id <> all (v_deletion_ids)
    order by tm.team_id, tm.created_at, tm.user_id
  );

  -- 所属と招待コードは連鎖で消える。
  delete from public.teams t
  where t.id = any (v_team_ids)
    and not exists (
      select 1 from public.team_members tm where tm.team_id = t.id and tm.user_id <> all (v_deletion_ids)
    );

  foreach v_user_id in array v_deletion_ids
  loop
    perform public.purge_account(v_user_id);
  end loop;

  select count(*) into v_count from auth.users u where u.id = any (v_deletion_ids);
  if v_count > 0 then
    raise exception '削除の記録にある利用者が % 人残っています', v_count;
  end if;
  select count(*) into v_count
  from public.teams t
  where not exists (select 1 from public.team_members tm where tm.team_id = t.id and tm.role = 'admin');
  if v_count > 0 then
    raise exception '管理者のいないチームが % 件あります', v_count;
  end if;
end;
$$;
