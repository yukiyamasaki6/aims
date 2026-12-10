"use client";

import { usePathname } from "next/navigation";
import { type ComponentType, useEffect } from "react";
import {
  type FramePath,
  framePathOf,
  NEW_ROUND_PATH,
  NEW_TEAM_PATH,
  ROUND_FRAME_PATH,
  ROUNDS_HISTORY_PATH,
  ROUNDS_PATH,
  TEAM_FRAME_PATH,
  TEAMS_PATH,
} from "@/routes";
import { useSession } from "@/session";
import { LeftPanel, useSettingsRoute } from "@/shell";
import { TeamAddScreen, TeamScreen, TeamsScreen } from "@/teams";
import { PlaceholderScreen } from "../placeholder-screen";
import { RoundsPlaceholderScreen } from "../rounds-placeholder-screen";
import { SettingsPanelEntry } from "./settings-panel-entry";

// サインイン後の画面の表(枠の経路ごとの画面の部品。その経路のページが返すものと同じ)。経路の表の型で、行の欠けを止める。
// ラウンドの画面と履歴は、段6まで仮の画面である。
const SCREENS: Record<FramePath, ComponentType> = {
  [ROUNDS_PATH]: RoundsPlaceholderScreen,
  [ROUNDS_HISTORY_PATH]: PlaceholderScreen,
  [NEW_ROUND_PATH]: PlaceholderScreen,
  [ROUND_FRAME_PATH]: PlaceholderScreen,
  [TEAMS_PATH]: TeamsScreen,
  [NEW_TEAM_PATH]: TeamAddScreen,
  [TEAM_FRAME_PATH]: TeamScreen,
};

// 画面は、Next.jsが描く子(読み込んだ文書の経路のページ)でなく、今のURLのパスから選んで描く。
// アプリの中の移動はHistory APIでURLだけを変え、Next.jsはパスを新しいURLに合わせるが、子は読み込んだ文書の経路のまま替えないため。
// このレイアウトの下の経路は、全て枠を持つ。
export default function MainLayout() {
  const Screen = SCREENS[framePathOf(usePathname()) as FramePath];
  const session = useSession();
  // セッションを失ったら/signinへ移す。認証が要る画面の集合(このレイアウトの下)の間、見張る。
  useEffect(() => session.watch(), [session]);
  // 設定パネルの開閉と表示は、URLのハッシュと履歴から決める。
  const settings = useSettingsRoute();

  // 設定パネルの入口はLeftPanelの外(兄弟)に描く。LeftPanelが本文領域に渡すメニューの文脈を受けず、項目の画面のヘッダーにメニューボタンを出さないため。
  return (
    <div className="flex h-full overflow-hidden">
      <LeftPanel onOpenSettings={settings.open}>
        <Screen />
      </LeftPanel>
      <SettingsPanelEntry route={settings} />
    </div>
  );
}
