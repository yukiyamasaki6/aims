// 公開面のテスト。入口(root-client-entry.tsx)と同じ形の依存で生成し、`rounds`の文脈と、この単位の文脈の内側で画面を描く。
// サーバーの接続は、接続の部品(`createDatabase<"history">`)を実物にし、SDKの接続だけを偽物にする。
import type { SupabaseClient } from "@supabase/supabase-js";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { Database } from "@/database-types";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { ProfileProvider } from "@/profile";
import { RoundsProvider } from "@/rounds";
import { resetIndexedDb } from "@/rounds/ledger/record-storage-test-helpers";
import { USER } from "@/rounds/ledger/round-records-test-helpers";
import { createDatabase, type DbResponse } from "@/server";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import { TeamsProvider } from "@/teams";
import { createTeamsRig } from "@/teams/teams-test-helpers";
import { createHistory, HistoryProvider, HistoryScreen } from ".";
import type { HistoryDeps } from "./history";
import {
  installFakeIntersectionObserver,
  roundsOf,
} from "./history-screen-test-helpers";

vi.mock("next/navigation", async () => {
  const { fakeSearchParams } = await import("./search-params-test-helpers");
  return { useSearchParams: fakeSearchParams.useSearchParams };
});

const LIST: DbResponse = {
  data: {
    rounds: [
      {
        id: "round-1",
        name: "午前練習",
        date: "2026-09-15",
        format: "outdoor",
        bow_type: "recurve",
        category: "practice",
        weather: null,
        wind: null,
        total: 300,
        distances: [],
        owned: true,
        owner_names: [],
      },
    ],
    after: null,
  },
  error: null,
  status: 200,
};

let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  installFakeIntersectionObserver();
});

afterEach(() => {
  viewport.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

// 入口が組み立てる依存。ラウンドは、入口が先に生成した生成物を渡す。
function compose() {
  const client = { rpc: vi.fn(async () => LIST) };
  const connectivity = createFakeConnectivity();
  const clock = createManualClock();
  const pageNavigation = createFakePageNavigation({ here: "/rounds/history" });
  const { rounds } = roundsOf();
  const deps: HistoryDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader().sessionReader,
      connectivity,
      clock,
    }),
    database: createDatabase<"history">(
      () => client as unknown as SupabaseClient<Database>,
    ),
    pageNavigation: pageNavigation.pageNavigation,
    connectivity,
    clock,
    rounds,
  };
  return { deps, client, rounds, pageNavigation };
}

describe("history の公開面", () => {
  it("`rounds`の文脈とこの単位の文脈の内側で画面を描くと、既定の条件から作った引数で一覧の関数を呼び、所属するチームは読まずに、一覧を表示する", async () => {
    // Given
    resetIndexedDb();
    const { deps, client, rounds, pageNavigation } = compose();
    const teamsRig = createTeamsRig();
    const history = createHistory(deps);
    // 入口は、記録の利用者を決めてからラウンドの生成物を始める。
    rounds.start(USER);

    // When
    render(
      <IntlTestProvider>
        <AppLinkTestProvider>
          <RoundsProvider rounds={rounds}>
            <ProfileProvider profile={teamsRig.profile}>
              <TeamsProvider
                teams={teamsRig.teams}
                navigation={teamsRig.navigation.pageNavigation}
              >
                <HistoryProvider history={history}>
                  <HistoryScreen />
                </HistoryProvider>
              </TeamsProvider>
            </ProfileProvider>
          </RoundsProvider>
        </AppLinkTestProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(await screen.findByText("午前練習")).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith(
      "rounds_list",
      expect.objectContaining({ p_owner_ids: [USER], p_limit: 50 }),
    );
    expect(teamsRig.readCount()).toBe(0);
    expect(pageNavigation.rewrite).toHaveBeenCalledExactlyOnceWith(
      "/rounds/history?return=1",
    );
  });
});
