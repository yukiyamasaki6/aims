"use client";

import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { TEAMS_PATH, teamPath } from "@/routes";
import { LeftPanelItem } from "@/shell";
import { useTeamList, useTeams } from "./teams-context";

// サーバーの描画と水和では、保存を読まず、開いた形にする。
const OPEN_BEFORE_HYDRATION = () => true;

// レフトパネルの「チーム」のまとまり。開閉する見出し、所属するチームの行、参加と作成の画面への行を持つ。行は移動の添え物なので、読めない間は何も出さず、待ちも失敗も示さない。
export function TeamSection({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("teams");
  const { section } = useTeams();
  const teams = useTeamList();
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
      {open && (
        <>
          {teams !== null && teams.length > 0 && (
            <ul>
              {teams.map((team) => (
                <li key={team.id}>
                  <LeftPanelItem
                    href={teamPath(team.id)}
                    onNavigate={onNavigate}
                  >
                    <span className="min-w-0 truncate">{team.name}</span>
                  </LeftPanelItem>
                </li>
              ))}
            </ul>
          )}
          <LeftPanelItem href={TEAMS_PATH} onNavigate={onNavigate}>
            <Plus aria-hidden="true" className="size-5 shrink-0" />
            {t("joinTeam")}
          </LeftPanelItem>
        </>
      )}
    </>
  );
}
