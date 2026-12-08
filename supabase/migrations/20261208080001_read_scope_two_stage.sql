begin;

set lock_timeout = '1s';
set statement_timeout = '5s';

-- ラウンドの読める範囲のSELECTポリシーを、矢の表と同じ2段の書き方(自分が所有者のラウンドと、チームの仲間が所有者のラウンド)にそろえ、`can_read_round`と`readable_round_ids`を除く。読める集合は変えない(docs/features/teams/sharing/design.md)。

drop policy select_if_readable on public.rounds;
create policy select_if_readable on public.rounds for select to authenticated
  using (
    id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = rounds.id
    )
  );

drop policy select_if_readable on public.distances;
create policy select_if_readable on public.distances for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = distances.round_id
    )
  );

drop policy select_if_readable on public.round_owners;
create policy select_if_readable on public.round_owners for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = round_owners.round_id
    )
  );

drop policy select_if_readable on public.round_events;
create policy select_if_readable on public.round_events for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = round_events.round_id
    )
  );

drop policy select_if_readable on public.distance_events;
create policy select_if_readable on public.distance_events for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = distance_events.round_id
    )
  );

drop policy select_if_readable on public.round_owner_events;
create policy select_if_readable on public.round_owner_events for select to authenticated
  using (
    round_id in (select o.id from public.owned_round_ids() o(id))
    or exists (
      select 1 from private.team_rounds v
      where v.round_id = round_owner_events.round_id
    )
  );

drop function public.can_read_round(uuid);
drop function public.readable_round_ids();

commit;
