"use client";

import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useSyncExternalStore } from "react";
import { TEAMS_PATH, teamPath } from "@/routes";
import { LeftPanelItem } from "@/shell";
import { FetchState, Skeleton } from "@/ui";
import { useTeams } from "./teams-context";

const SKELETON_ROWS = [0, 1, 2];

// サーバーの描画と水和では、保存を読まず、開いた形にする。
const OPEN_BEFORE_HYDRATION = () => true;

// レフトパネルの「チーム」のまとまり。開閉する見出し、所属するチームの行、参加と作成の画面への行を持つ。一覧の読み込みの失敗は、閉じていても出す。
export function TeamSection({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("teams");
  const { list, section } = useTeams();
  const { teams, failure } = useSyncExternalStore(
    list.subscribe,
    list.read,
    list.read,
  );
  const open = useSyncExternalStore(
    section.subscribe,
    section.isOpen,
    OPEN_BEFORE_HYDRATION,
  );
  const Mark = open ? ChevronDown : ChevronRight;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={section.toggle}
        className="flex h-11 w-full items-center gap-1 rounded-lg px-3 text-muted-foreground text-xs transition-colors hover:bg-foreground/5"
      >
        {t("sectionHeading")}
        <Mark aria-hidden="true" className="size-4 shrink-0" />
      </button>
      {/* 行が多くても画面の中に出るように、行の上に置く。`FetchState`は残りの高さに広がるので、flexでない要素で包む。 */}
      {failure !== null && (
        <div className="py-3">
          <FetchState view={{ status: failure }} onRetry={list.retry} />
        </div>
      )}
      {open && (
        <>
          {teams === null ? (
            failure === null && <TeamRowsSkeleton />
          ) : teams.length > 0 ? (
            <ul>
              {teams.map((team) => (
                <li key={team.id}>
                  <LeftPanelItem
                    href={teamPath(team.id)}
                    onNavigate={onNavigate}
                  >
                    {/* 文字の始まりを、アイコンのある項目の文字にそろえる。 */}
                    <span className="min-w-0 truncate pl-7">{team.name}</span>
                  </LeftPanelItem>
                </li>
              ))}
            </ul>
          ) : null}
          <LeftPanelItem href={TEAMS_PATH} onNavigate={onNavigate}>
            <Plus aria-hidden="true" className="size-5 shrink-0" />
            {t("joinTeam")}
          </LeftPanelItem>
        </>
      )}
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
// まとまりは2か所に描かれるので、入口が1回だけ使う。
export function useTeamListUpdates(pathname: string) {
  const { list } = useTeams();
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathnameが変わるたびに読み直す
  useEffect(() => list.refresh(), [list, pathname]);
  return list.refresh;
}
