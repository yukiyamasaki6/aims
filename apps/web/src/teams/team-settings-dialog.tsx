import { SlidersHorizontal, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  TEAM_SETTINGS_GENERAL_HASH,
  TEAM_SETTINGS_MEMBERS_HASH,
} from "@/routes";
import { CategoryDialog } from "@/shell";
import type { TeamSettingsView } from "./team-settings-location";

// チーム設定。分類つきのダイアログに、チームの設定の分類を渡す。
// view: 開いている分類(閉じているときはnull)。children: 分類の中身。
export function TeamSettingsDialog({
  view,
  onMove,
  onClose,
  children,
}: {
  view: TeamSettingsView | null;
  onMove: (view: TeamSettingsView) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("teams");
  return (
    <CategoryDialog
      open={view !== null}
      title={t("teamSettings")}
      closeLabel={t("close")}
      onClose={onClose}
      categories={[
        {
          key: "members",
          href: TEAM_SETTINGS_MEMBERS_HASH,
          icon: UsersRound,
          label: t("members"),
          current: view === "members",
          onSelect: () => onMove("members"),
        },
        {
          key: "general",
          href: TEAM_SETTINGS_GENERAL_HASH,
          icon: SlidersHorizontal,
          label: t("general"),
          current: view === "general",
          onSelect: () => onMove("general"),
        },
      ]}
    >
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex max-w-xl flex-col gap-6 px-8 pt-4 pb-8">
          {children}
        </div>
      </div>
    </CategoryDialog>
  );
}
