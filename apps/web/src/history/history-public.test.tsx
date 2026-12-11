// 公開面のテスト。入口(root-client-entry.tsx)と同じ形の依存で生成し、`rounds`の文脈と、この単位の文脈の内側で画面を描く。
// サーバーの接続は、接続の部品(`createDatabase<"history">`)を実物にし、SDKの接続だけを偽物にする。
import type { SupabaseClient } from "@supabase/supabase-js";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher, type FetchResult } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import type { Database } from "@/database-types";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { RoundsProvider } from "@/rounds";
import { resetIndexedDb } from "@/rounds/ledger/record-storage-test-helpers";
import { flush, USER } from "@/rounds/ledger/round-records-test-helpers";
import { createDatabase, type DbResponse } from "@/server";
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
import type { People } from "@/teams";
import { createHistory, HistoryProvider, HistoryScreen } from ".";
import type { HistoryDeps } from "./history";
import { useHistory } from "./history-context";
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

// 入口が組み立てる依存。チームとラウンドは、入口が先に生成した生成物を渡す。
function compose() {
  const client = { rpc: vi.fn(async () => LIST) };
  const connectivity = createFakeConnectivity();
  const clock = createManualClock();
  const pageNavigation = createFakePageNavigation({ here: "/rounds/history" });
  const fetchPeople = vi.fn(
    async (): Promise<FetchResult<People>> => ({
      status: "ok",
      data: { selfId: USER, teams: [] },
    }),
  );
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
    teams: { fetchPeople },
    rounds,
  };
  return { deps, client, fetchPeople, rounds, pageNavigation };
}

describe("history の公開面", () => {
  it("生成は、通信もチームの照会もしない", () => {
    // Given
    const { deps, client, fetchPeople } = compose();

    // When
    createHistory(deps);

    // Then
    expect(client.rpc).not.toHaveBeenCalled();
    expect(fetchPeople).not.toHaveBeenCalled();
  });

  it("`rounds`の文脈とこの単位の文脈の内側で画面を描くと、既定の条件から作った引数で一覧の関数を呼び、選択肢を照会して、一覧を表示する", async () => {
    // Given
    resetIndexedDb();
    const { deps, client, fetchPeople, rounds, pageNavigation } = compose();
    const history = createHistory(deps);
    // 入口は、記録の利用者を決めてからラウンドの生成物を始める。
    rounds.start(USER);
    await flush();

    // When
    render(
      <IntlTestProvider>
        <RoundsProvider rounds={rounds}>
          <HistoryProvider history={history}>
            <HistoryScreen />
          </HistoryProvider>
        </RoundsProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(await screen.findByText("午前練習")).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledExactlyOnceWith(
      "rounds_list",
      expect.objectContaining({ p_owner_ids: [USER], p_limit: 50 }),
    );
    await waitFor(() => expect(fetchPeople).toHaveBeenCalledTimes(1));
    expect(pageNavigation.replace).toHaveBeenCalledExactlyOnceWith(
      "/rounds/history?return=1",
    );
  });

  it("この単位の文脈の外で手続きを読むと、例外にする", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const read = () =>
      renderHook(() => useHistory(), {
        wrapper: ({ children }: { children: ReactNode }) => <>{children}</>,
      });

    // Then
    expect(read).toThrow("HistoryProvider がありません。");
  });
});
