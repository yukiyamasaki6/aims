// チームの画面のテストの組み立て。手続きと取得の手続きと画面の遷移は実物で、問い合わせと書き込み、サインインの状態、通信の可否、時計を偽物にする。
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { SessionReading } from "@/features/auth/application/session";
import {
  createFakeSessionReader,
  type FakeSessionReading,
} from "@/features/auth/application/session-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import {
  createFakeConnectivity,
  type FakeConnectivity,
} from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createContentFetcher } from "@/shared/fetching/content-fetcher";
import { whenOnline } from "@/shared/fetching/when-online";
import { createTeamCommands } from "../application/team-commands";
import {
  createFakeTeamGateway,
  type FakeTeam,
} from "../application/team-gateway-test-helpers";
import { TeamCommandsProvider } from "./teams-context";

export const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

// 利用者`user-1`(佐藤)が、指定した権限のチーム。相手は鈴木(もう一方の権限)。
export function teamWith(
  selfRole: "admin" | "member",
  overrides: Partial<FakeTeam> = {},
): FakeTeam {
  return {
    id: TEAM_ID,
    name: "朝練",
    inviteCode: null,
    members: [
      { userId: "user-1", name: "佐藤", role: selfRole },
      {
        userId: "user-2",
        name: "鈴木",
        role: selfRole === "admin" ? "member" : "admin",
      },
    ],
    ...overrides,
  };
}

export function renderWithTeams(
  screen: ReactNode,
  options: {
    teams?: FakeTeam[];
    userName?: string | null;
    offline?: boolean;
    // 描画の時点のサインインの状態。省くと認証済み。
    reading?: SessionReading;
  } = {},
  // 描画の前の、偽物の準備。
  arrange: (
    rig: ReturnType<typeof createFakeTeamGateway> & {
      connectivity: FakeConnectivity;
    },
  ) => void = () => {},
) {
  const clock = createManualClock(1000);
  const connectivity = createFakeConnectivity(options.offline);
  // テストが差し替える、今のサインインの状態。
  const session: { reading: SessionReading } = {
    reading: options.reading ?? { status: "authenticated", userId: "user-1" },
  };
  const readings: FakeSessionReading[] = [async () => session.reading];
  const { sessionReader } = createFakeSessionReader(readings);
  const fake = createFakeTeamGateway({
    teams: options.teams,
    userName: options.userName,
  });
  arrange({ ...fake, connectivity });
  const commands = createTeamCommands({
    gateway: fake.gateway,
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    pageNavigation: createBrowserPageNavigation(),
  });
  const online = (listener: () => void) => whenOnline(connectivity, listener);
  const rendered = render(
    <TeamCommandsProvider commands={commands} whenOnline={online}>
      {screen}
    </TeamCommandsProvider>,
    { wrapper: IntlTestProvider },
  );
  return { ...rendered, ...fake, clock, connectivity, session };
}

// 送っている間に通信できなくなり、届かなかった問い合わせ。
export function offlineReply(connectivity: FakeConnectivity) {
  return async () => {
    connectivity.goOffline();
    return { status: "comm-failure" } as const;
  };
}

// 解決済みの非同期の処理と、その後の再描画を進める。
export const settle = () => act(async () => {});
