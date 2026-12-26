"use client";

import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { TEAMS_PATH, teamPath } from "@/routes";
import { LeftPanelItem } from "@/shell";
import { SECTION_FORM_ATTRIBUTE } from "./team-section-mark";
import { useTeamList, useTeams } from "./teams-context";

// サーバーの描画と水和では、保存を読めない。
const UNKNOWN_BEFORE_HYDRATION = () => null;

// レフトパネルの「チーム」のまとまり。開閉する見出し、所属するチームの行、参加と作成の画面への行を持つ。行は移動の添え物なので、読めない間は何も出さず、待ちも失敗も示さない。
export function TeamSection({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations("teams");
  const { section } = useTeams();
  const teams = useTeamList();
  const open = useSyncExternalStore(
    section.subscribe,
    section.isOpen,
    UNKNOWN_BEFORE_HYDRATION,
  );
  // 開閉が分からない間は両方の形を描き、描く前の印のスタイルが片方を隠す。
  const formOf = (form: "open" | "closed") => ({
    [SECTION_FORM_ATTRIBUTE]: open === null ? form : undefined,
  });
  return (
    <>
      <button
        type="button"
        aria-expanded={open ?? undefined}
        onClick={section.toggle}
        className="flex h-11 w-full items-center gap-1 rounded-lg px-3 text-muted-foreground text-xs transition-colors hover:bg-foreground/5"
      >
        {t("sectionHeading")}
        {open !== false && (
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0"
            {...formOf("open")}
          />
        )}
        {open !== true && (
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0"
            {...formOf("closed")}
          />
        )}
      </button>
      {open !== false && (
        <div {...formOf("open")}>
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
        </div>
      )}
    </>
  );
}
