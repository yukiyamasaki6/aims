"use client";

import { useEffect, useSyncExternalStore } from "react";
import { teamPath } from "@/routes";
import { LeftPanelItem } from "@/shell";
import { FetchState, Skeleton } from "@/ui";
import { useTeams } from "./teams-context";

const SKELETON_ROWS = [0, 1, 2];

// レフトパネルの「チーム」の見出しの下の行。文字の始まりは、見出しの文字にそろえる。
export function TeamListItems({ onNavigate }: { onNavigate: () => void }) {
  const { list } = useTeams();
  const { teams, failure } = useSyncExternalStore(
    list.subscribe,
    list.read,
    list.read,
  );
  return (
    <>
      {/* 行が多くても画面の中に出るように、行の上に置く。`FetchState`は残りの高さに広がるので、flexでない要素で包む。 */}
      {failure !== null && (
        <div className="py-3">
          <FetchState view={{ status: failure }} onRetry={list.retry} />
        </div>
      )}
      {teams === null ? (
        failure === null && <TeamRowsSkeleton />
      ) : teams.length > 0 ? (
        <ul>
          {teams.map((team) => (
            <li key={team.id}>
              <LeftPanelItem href={teamPath(team.id)} onNavigate={onNavigate}>
                <span className="min-w-0 truncate pl-7">{team.name}</span>
              </LeftPanelItem>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

// 所属するチームの行の場所。
function TeamRowsSkeleton() {
  return (
    <div role="status" aria-busy="true">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex h-11 items-center pr-3 pl-10">
          <Skeleton className="h-4 w-28" />
        </div>
      ))}
    </div>
  );
}

// 画面を開いたときとパスが変わったときに、一覧を読み直す。返す関数は、ほかの契機の読み直しに使う。
// 一覧の部品は2か所に描かれるので、入口が1回だけ使う。
export function useTeamListUpdates(pathname: string) {
  const { list } = useTeams();
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathnameが変わるたびに読み直す
  useEffect(() => list.refresh(), [list, pathname]);
  return list.refresh;
}
