// チームの画面のテストの組み立て。手続きは実物で、問い合わせと書き込み、サインインの状態、通信の可否、時計、IDを偽物にする。
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { SessionReading } from "@/features/auth/application/session";
import {
  createFakeSessionReader,
  type FakeSessionReading,
} from "@/features/auth/application/session-reader-test-helpers";
import { createFakeUniqueIds } from "@/features/rounds/application/fake-unique-ids-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createTeamCommands } from "../application/team-commands";
import {
  createFakeTeamGateway,
  type FakeTeam,
} from "../application/team-gateway-test-helpers";
import { TeamCommandsProvider } from "./teams-context";
import { UserNameGate } from "./user-name-gate";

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
    // `/teams`配下のレイアウトと同じく、ユーザー名の確認で包む。
    gated?: boolean;
  } = {},
  // 描画の前の、偽物の準備。
  arrange: (
    gateway: ReturnType<typeof createFakeTeamGateway>,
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
  const { ids } = createFakeUniqueIds({ prefix: "new-team" });
  const fake = createFakeTeamGateway({
    teams: options.teams,
    userName: options.userName,
  });
  arrange(fake);
  const commands = createTeamCommands({
    gateway: fake.gateway,
    sessionReader,
    connectivity,
    clock,
    ids,
  });
  const rendered = render(
    <TeamCommandsProvider commands={commands}>
      {options.gated ? <UserNameGate>{screen}</UserNameGate> : screen}
    </TeamCommandsProvider>,
    { wrapper: IntlTestProvider },
  );
  return { ...rendered, ...fake, clock, connectivity, session };
}

// 解決済みの非同期の処理と、その後の再描画を進める。
export const settle = () => act(async () => {});
