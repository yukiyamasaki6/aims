-- 自分のラウンドからの一括取得と、矢の読み取り範囲。読める集合は変えない。
begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function public.owned_round_ids() returns setof uuid
    language sql stable security definer
    set search_path to 'public'
    as $$
  select ro.round_id
  from public.round_owners ro
  where ro.user_id = auth.uid()
$$;
alter function public.owned_round_ids() owner to postgres;
revoke execute on function public.owned_round_ids() from public, anon;
grant execute on function public.owned_round_ids() to authenticated;

create or replace view private.team_rounds with (security_barrier) as
  select ro.round_id
  from public.team_members mine
  join public.team_members mate on mate.team_id = mine.team_id
  join public.round_owners ro on ro.user_id = mate.user_id
  where mine.user_id = auth.uid();
alter view private.team_rounds owner to postgres;
revoke all on private.team_rounds from public;
grant select on private.team_rounds to authenticated;

drop policy select_if_readable on public.shots;
create policy select_if_readable on public.shots for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = shots.round_id
    )
  );
drop policy select_if_readable on public.shot_events;
create policy select_if_readable on public.shot_events for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = shot_events.round_id
    )
  );

-- SET search_pathを付けない(付けるとインライン化されず、PostgRESTの条件が関数の結果に後からかかり、所有ラウンド全件にroundsのRLSの判定が走る)。名前はスキーマで修飾する。
create or replace function public.owned_rounds(p_ids uuid[] default null) returns setof public.rounds
    language sql stable security invoker
    as $$
  select r.*
  from public.owned_round_ids() o(id)
  join public.rounds r on r.id = o.id
  where p_ids is null or o.id = any (p_ids)
$$;
alter function public.owned_rounds(uuid[]) owner to postgres;
revoke execute on function public.owned_rounds(uuid[]) from public, anon;
grant execute on function public.owned_rounds(uuid[]) to authenticated;

commit;
