"use client";

import { usePathname } from "next/navigation";
import { type ComponentType, useEffect } from "react";
import { HistoryScreen, RecentActivity } from "@/history";
import {
  RoundDetailScreen,
  RoundJoinScreen,
  RoundStartScreen,
  RoundsHomeScreen,
} from "@/rounds";
import {
  type FramePath,
  framePathOf,
  NEW_ROUND_PATH,
  ROUND_FRAME_PATH,
  ROUNDS_HISTORY_PATH,
  ROUNDS_JOIN_PATH,
  ROUNDS_PATH,
  type SIGN_IN_PATH,
  TEAM_FRAME_PATH,
  TEAMS_JOIN_PATH,
  TEAMS_PATH,
} from "@/routes";
import { useSession } from "@/session";
import { LeftPanel, useBeginMove, useSettingsRoute } from "@/shell";
import { TeamJoinScreen, TeamScreen, TeamSection, TeamsScreen } from "@/teams";
import { SettingsPanelEntry } from "./settings-panel-entry";

// 最近の活動は`history`が持ち、`rounds`と`teams`は`history`を読まないので、ここで結ぶ。
function HomeScreen() {
  return <RoundsHomeScreen recentActivity={<RecentActivity team={null} />} />;
}

function TeamDetailScreen() {
  return (
    <TeamScreen recentActivity={(team) => <RecentActivity team={team} />} />
  );
}

// サインイン後の画面の表(枠の経路ごとの画面の部品。その経路のページが返すものと同じ)。経路の表の型で、行の欠けを止める。
// サインイン画面の枠は、このレイアウトの外のページで、表に入れない。
const SCREENS: Record<
  Exclude<FramePath, typeof SIGN_IN_PATH>,
  ComponentType
> = {
  [ROUNDS_PATH]: HomeScreen,
  [ROUNDS_HISTORY_PATH]: HistoryScreen,
  [NEW_ROUND_PATH]: RoundStartScreen,
  [ROUNDS_JOIN_PATH]: RoundJoinScreen,
  [ROUND_FRAME_PATH]: RoundDetailScreen,
  [TEAMS_PATH]: TeamsScreen,
  [TEAMS_JOIN_PATH]: TeamJoinScreen,
  [TEAM_FRAME_PATH]: TeamDetailScreen,
};

// 画面は、Next.jsが描く子(読み込んだ文書の経路のページ)でなく、今のURLのパスから選んで描く。
// アプリの中の移動はHistory APIでURLだけを変え、Next.jsはパスを新しいURLに合わせるが、子は読み込んだ文書の経路のまま替えないため。
// このレイアウトの下の経路は、全て枠を持つ。
export default function MainLayout() {
  const pathname = usePathname();
  const Screen = SCREENS[framePathOf(pathname) as keyof typeof SCREENS];
  const session = useSession();
  // セッションを失ったら/signinへ移す。認証が要る画面の集合(このレイアウトの下)の間、見張る。
  useEffect(() => session.watch(), [session]);
  // 設定パネルの開閉と表示は、URLのハッシュと履歴から決める。
  const settings = useSettingsRoute();
  const begin = useBeginMove();

  // 設定パネルの入口はLeftPanelの外(兄弟)に描く。LeftPanelが本文領域に渡すメニューの文脈を受けず、項目の画面のヘッダーにメニューボタンを出さないため。
  return (
    <div className="flex h-full overflow-hidden">
      <LeftPanel
        onOpenSettings={() => {
          // パネルはURLのハッシュで開くので、下の画面が後から移ると閉じる。待っている移動をやめる。
          begin();
          settings.open();
        }}
        // 「チーム」のまとまりは`teams`が持ち、`shell`は`teams`を読まないので、ここで結ぶ。
        teamSection={(onNavigate) => <TeamSection onNavigate={onNavigate} />}
      >
        <Screen />
      </LeftPanel>
      <SettingsPanelEntry route={settings} />
    </div>
  );
}
