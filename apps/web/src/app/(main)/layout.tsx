"use client";

import { usePathname } from "next/navigation";
import { type ComponentType, useEffect } from "react";
import { useSession } from "@/features/auth/ui/session-context";
import { LeftPanel } from "@/features/navigation/ui/left-panel";
import { framePathOf } from "@/features/offline-pwa/domain/frame-routes";
import { useSettingsRoute } from "@/features/settings/ui/use-settings-route";
import {
  NEW_ROUND_PATH,
  NEW_TEAM_PATH,
  ROUND_FRAME_PATH,
  ROUNDS_HISTORY_PATH,
  ROUNDS_PATH,
  TEAM_FRAME_PATH,
  TEAMS_PATH,
} from "@/routes";
import RoundPage from "./rounds/[id]/page";
import RoundsHistoryPage from "./rounds/history/page";
import NewRoundPage from "./rounds/new/page";
import RoundsPage from "./rounds/page";
import { SettingsPanelEntry } from "./settings-panel-entry";
import TeamPage from "./teams/[id]/page";
import NewTeamPage from "./teams/new/page";
import TeamsPage from "./teams/page";

// 枠の経路ごとの画面(その経路のページ)。
const PAGES: Record<string, ComponentType> = {
  [ROUNDS_PATH]: RoundsPage,
  [ROUNDS_HISTORY_PATH]: RoundsHistoryPage,
  [NEW_ROUND_PATH]: NewRoundPage,
  [ROUND_FRAME_PATH]: RoundPage,
  [TEAMS_PATH]: TeamsPage,
  [NEW_TEAM_PATH]: NewTeamPage,
  [TEAM_FRAME_PATH]: TeamPage,
};

// 画面は、Next.jsが描く子(読み込んだ文書の経路のページ)でなく、今のURLのパスから選んで描く。
// アプリの中の移動はHistory APIでURLだけを変え、Next.jsはパスを新しいURLに合わせるが、子は読み込んだ文書の経路のまま替えないため。
// このレイアウトの下の経路は、全て枠を持つ。
export default function MainLayout() {
  const Page = PAGES[framePathOf(usePathname()) as string];
  // アプリで1つの手続き(入口が生成して渡す)。
  const session = useSession();
  // セッションを失ったら/signinへ移す。認証が要る画面の集合(このレイアウトの下)の間、見張る。
  useEffect(() => session.watch(), [session]);
  // 設定パネルの開閉と表示は、URLのハッシュと履歴から決める。
  const settings = useSettingsRoute();

  // 設定パネルの入口はLeftPanelの外(兄弟)に描く。LeftPanelが本文領域に渡すメニューの文脈を受けず、項目の画面のヘッダーにメニューボタンを出さないため。
  return (
    <div className="flex h-full overflow-hidden">
      <LeftPanel
        settings={{
          open: settings.view !== null,
          onOpen: settings.open,
        }}
      >
        <Page />
      </LeftPanel>
      <SettingsPanelEntry route={settings} />
    </div>
  );
}
