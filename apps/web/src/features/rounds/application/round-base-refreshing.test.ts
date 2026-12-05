import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSessionReader } from "@/features/auth/application/session-reader-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createIndexedDbOpLogStore } from "@/lib/local-op-log/infrastructure/indexeddb-op-log-store";
import type { FetchResult } from "../domain/fetch-status";
import { FETCH_TIMEOUT_MS } from "../domain/fetch-wait";
import type { QueryOutcome } from "../domain/query-outcome";
import type { RoundBaseRecord } from "../domain/round-base";
import {
  roundBase,
  roundCreated,
  roundDisabled,
  roundUpdated,
} from "../domain/round-op-test-helpers";
import { roundStreamRules } from "../domain/round-retention";
import {
  baseAfterWriteback,
  baseBeforeWriteback,
} from "../domain/round-writeback-test-helpers";
import { roundStreamId, type SyncOperation } from "../domain/sync-events";
import { createContentFetcher } from "./content-fetcher";
import { createRoundBaseRefreshing } from "./round-base-refreshing";
import {
  createRoundFetching,
  type FetchedRoundDetails,
  type RoundFetching,
  type RoundQueries,
} from "./round-fetching";
import { createRoundRecordHub } from "./round-record-hub";
import {
  createDeviceRoundHub,
  createTestRoundHub,
} from "./round-record-test-helpers";

// 公開の契約(取得の戻り値)から、取得の結果の型を得る。
type RoundDetailResult = Awaited<ReturnType<RoundFetching["fetchRoundDetail"]>>;
type FetchedRoundDetail =
  FetchedRoundDetails["rounds"] extends Map<string, infer Detail>
    ? Detail
    : never;

const NOT_FOUND = {
  status: "not-found",
  startedAt: 200,
  userId: "user-1",
} as const;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function detail(
  status: "in_progress" | "completed",
  overrides: Partial<FetchedRoundDetail> = {},
): FetchedRoundDetail {
  return {
    base: roundBase({ status, revisions: { round: 3 } }),
    startedAt: 100,
    userId: "user-1",
    ...overrides,
  };
}

function fetchedOf(
  rounds: [string, FetchedRoundDetail][],
  userId = "user-1",
): FetchResult<FetchedRoundDetails> {
  return {
    status: "ok",
    data: { rounds: new Map(rounds), startedAt: 100, userId },
  };
}

// 取得の順序は別のテストで確かめるため、取得の約束を差し替える。端末の記録と依頼の記録は実物を使う。
async function setup(
  userId: string | null = "user-1",
  createHub: () => Pick<
    ReturnType<typeof createTestRoundHub>,
    "hub"
  > = createTestRoundHub,
) {
  const { hub } = createHub();
  hub.start(userId);
  await hub.ready();
  const fetching = {
    fetchRoundDetails: vi.fn(),
    fetchRoundDetail: vi.fn(),
    fetchSyncGeneration: vi.fn<RoundFetching["fetchSyncGeneration"]>(
      async () => ({ status: "ok", data: null }),
    ),
  };
  const refresh = createRoundBaseRefreshing({
    hub,
    fetching: fetching as unknown as RoundFetching,
  });
  return { hub, fetching, refresh };
}

// 端末に、取得して保存したベースを持つ列を作る。
async function storeBase(
  tab: Awaited<ReturnType<typeof setup>>,
  roundId: string,
  status: "in_progress" | "completed" = "completed",
) {
  await tab.hub.commit(
    roundStreamId(roundId),
    detail(status).base,
    50,
    "user-1",
    null,
  );
}

describe("refreshAll", () => {
  it("端末が保持するラウンドのIDを取得に渡し、返ったラウンドごとにベースを反映する", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf([
        ["in-progress", detail("in_progress")],
        ["kept", detail("completed")],
      ]),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.fetching.fetchRoundDetails).toHaveBeenCalledWith(["kept"]);
    expect(tab.hub.record(roundStreamId("in-progress")).base).toMatchObject({
      startedAt: 100,
      base: { revisions: { round: 3 } },
    });
    expect(tab.hub.record(roundStreamId("kept")).base?.startedAt).toBe(100);
  });

  it("未反映の操作がない読むだけのベースを反映したラウンドは、端末に保存せず、取得にIDを渡さない", async () => {
    // Given
    // 保持の規則は端末の保存の実物が当てる。
    globalThis.indexedDB = new IDBFactory();
    const tab = await setup("user-1", createDeviceRoundHub);
    await storeBase(tab, "owned", "in_progress");
    const teammate = detail("in_progress").base;
    await tab.hub.commit(
      roundStreamId("teammate"),
      {
        ...teammate,
        tables: {
          ...teammate.tables,
          owners: [{ user_id: "user-other", shooter_number: 1, name: "佐藤" }],
          round: { ...teammate.tables.round, readOnly: true },
        },
      },
      50,
      "user-1",
      null,
    );
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf([["owned", detail("in_progress")]]),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.fetching.fetchRoundDetails).toHaveBeenCalledWith(["owned"]);
    expect([...(await tab.hub.readStored()).keys()]).toEqual([
      roundStreamId("owned"),
    ]);
  });

  it("端末の保存を読めないときは、取得全体が失敗扱いで何も取得せず、拒否しない", async () => {
    // Given
    const tab = await setup();
    vi.spyOn(tab.hub, "readStored").mockRejectedValue(new Error("idb"));

    // When
    const refreshing = tab.refresh.refreshAll();

    // Then
    await expect(refreshing).resolves.toBeUndefined();
    expect(tab.fetching.fetchRoundDetails).not.toHaveBeenCalled();
  });

  it("取得が返さなかった保持のラウンドは、保存を消し、記録を削除済みにする", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "gone");
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf([["kept", detail("completed")]]),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.hub.record(roundStreamId("gone")).base).toEqual({
      startedAt: 100,
      generation: null,
      base: null,
    });
    expect(tab.hub.record(roundStreamId("kept")).base?.base).not.toBeNull();
    const stored = await tab.hub.readStored();
    expect(stored.has(roundStreamId("gone"))).toBe(false);
    expect(stored.has(roundStreamId("kept"))).toBe(true);
  });

  it("確定していない作成のラウンドは対象にしない。削除の操作が残るラウンドは、他と同じ規則で対象にする", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "deleted");
    await tab.hub.append(roundStreamId("deleted"), roundDisabled());
    await tab.hub.append(roundStreamId("creating"), roundCreated());
    tab.fetching.fetchRoundDetails.mockResolvedValue(fetchedOf([]));

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.fetching.fetchRoundDetails).toHaveBeenCalledWith(["deleted"]);
  });

  it("二重の削除の後に、サーバーから返らないラウンドは、削除の操作が列から外れても記録は削除済みのままで保存に何も残らず、再表示されない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "twice");
    const stream = roundStreamId("twice");
    await tab.hub.append(stream, roundDisabled());
    tab.fetching.fetchRoundDetails.mockResolvedValue(fetchedOf([]));

    // When
    await tab.refresh.refreshAll();
    tab.hub.applySendResults(
      stream,
      [roundDisabled().eventId],
      [
        {
          revision: null,
          applied: false,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );
    await flush();

    // Then
    expect(tab.hub.record(stream).base).toEqual({
      startedAt: 100,
      generation: null,
      base: null,
    });
    expect(tab.hub.record(stream).items).toEqual([]);
    expect((await tab.hub.readStored()).has(stream)).toBe(false);
  });

  it("全ての反映を待ってから解決する", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "gone");
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf([["kept", detail("in_progress")]]),
    );
    const release = Promise.withResolvers<void>();
    const commit = tab.hub.commit.bind(tab.hub);
    vi.spyOn(tab.hub, "commit").mockImplementation(
      async (streamId, ...rest) => {
        if (streamId === roundStreamId("gone")) await release.promise;
        return commit(streamId, ...rest);
      },
    );
    let done = false;

    // When
    const refreshing = tab.refresh.refreshAll().then(() => {
      done = true;
    });
    await flush();
    const beforeRelease = done;
    release.resolve();
    await refreshing;

    // Then
    expect(beforeRelease).toBe(false);
    expect(tab.hub.record(roundStreamId("gone")).base?.base).toBeNull();
  });

  it("取得が失敗したときは、ベースも削除の印も変えず、拒否しない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockResolvedValue({
      status: "error",
      reason: "failed",
    } satisfies FetchResult<FetchedRoundDetails>);

    // When
    const refreshing = tab.refresh.refreshAll();

    // Then
    await expect(refreshing).resolves.toBeUndefined();
    expect(tab.hub.record(roundStreamId("kept")).base?.startedAt).toBe(50);
  });

  it("取得が例外を投げても、拒否せず、何も変えない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockRejectedValue(new Error("boom"));

    // When
    const refreshing = tab.refresh.refreshAll();

    // Then
    await expect(refreshing).resolves.toBeUndefined();
    expect(tab.hub.record(roundStreamId("kept")).base?.startedAt).toBe(50);
  });

  it("他の利用者の取得は、端末の保存にも、このタブのメモリにも反映しない", async () => {
    // Given
    const tab = await setup("user-1");
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf(
        [["r-1", detail("in_progress", { userId: "user-2" })]],
        "user-2",
      ),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.hub.record(roundStreamId("r-1")).base).toBeUndefined();
    expect((await tab.hub.readStored()).size).toBe(0);
  });
});

describe("refreshRound", () => {
  it("取得したラウンドのベースを反映し、okを返す(dataはnull)", async () => {
    // Given
    const tab = await setup();
    tab.fetching.fetchRoundDetail.mockResolvedValue({
      status: "ok",
      data: detail("in_progress"),
    });

    // When
    const result = await tab.refresh.refreshRound("r-1");

    // Then
    expect(result).toEqual({ status: "ok", data: null });
    expect(tab.hub.record(roundStreamId("r-1")).base?.startedAt).toBe(100);
  });

  it("取り直しの開始で、効かなかった結果の印を消す", async () => {
    // Given
    const tab = await setup();
    await tab.hub.append(roundStreamId("r-1"), roundUpdated());
    tab.hub.applySendResults(
      roundStreamId("r-1"),
      [roundUpdated().eventId],
      [
        {
          revision: null,
          applied: false,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );
    const pending = Promise.withResolvers<RoundDetailResult>();
    tab.fetching.fetchRoundDetail.mockReturnValue(pending.promise);

    // When
    const refreshing = tab.refresh.refreshRound("r-1");
    const clearedAtStart = !tab.hub.divergedStreams().has(roundStreamId("r-1"));
    pending.resolve(NOT_FOUND);
    await refreshing;

    // Then
    expect(clearedAtStart).toBe(true);
  });

  it("取得が見つからない、または失敗したときは、その結果を返し、見つからないときだけ記録を削除済みにする", async () => {
    // Given
    const tab = await setup();
    tab.fetching.fetchRoundDetail.mockResolvedValueOnce(NOT_FOUND);

    // When
    const missing = await tab.refresh.refreshRound("r-1");
    tab.fetching.fetchRoundDetail.mockResolvedValueOnce({ status: "offline" });
    const offline = await tab.refresh.refreshRound("r-2");
    tab.fetching.fetchRoundDetail.mockResolvedValueOnce({
      status: "error",
      reason: "unauthenticated",
    });
    const error = await tab.refresh.refreshRound("r-3");

    // Then
    expect(missing).toEqual({ status: "not-found" });
    expect(offline).toEqual({ status: "offline" });
    expect(error).toEqual({ status: "error", reason: "unauthenticated" });
    expect(tab.hub.record(roundStreamId("r-1")).base?.base).toBeNull();
    expect(tab.hub.record(roundStreamId("r-2")).base).toBeUndefined();
    expect(tab.hub.record(roundStreamId("r-3")).base).toBeUndefined();
  });
});

describe("refreshRound の見つからない反映", () => {
  it("見つからないとき、端末にあるラウンドは保存を消し、記録を削除済みにする", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "r-1");
    tab.fetching.fetchRoundDetail.mockResolvedValue(NOT_FOUND);

    // When
    await tab.refresh.refreshRound("r-1");

    // Then
    const stream = roundStreamId("r-1");
    expect(tab.hub.record(stream).base).toEqual({
      startedAt: 200,
      generation: null,
      base: null,
    });
    expect((await tab.hub.readStored()).has(stream)).toBe(false);
  });

  it("記録の無いIDも、保存を増やさず、記録だけを削除済みにする", async () => {
    // Given
    const tab = await setup();
    tab.fetching.fetchRoundDetail.mockResolvedValue(NOT_FOUND);

    // When
    await tab.refresh.refreshRound("never");

    // Then
    const stream = roundStreamId("never");
    expect(tab.hub.record(stream).base).toEqual({
      startedAt: 200,
      generation: null,
      base: null,
    });
    expect((await tab.hub.readStored()).size).toBe(0);
  });

  it("未確定の作成だけが起点のラウンドは、見つからなくても書かない", async () => {
    // Given
    const tab = await setup();
    const stream = roundStreamId("creating");
    await tab.hub.append(stream, roundCreated());
    tab.fetching.fetchRoundDetail.mockResolvedValue(NOT_FOUND);

    // When
    await tab.refresh.refreshRound("creating");

    // Then
    expect(tab.hub.record(stream).base).toBeUndefined();
    expect(tab.hub.record(stream).items).toHaveLength(1);
  });

  it("取得の開始時点で未確定なら、取得中に作成が確定しても書かない", async () => {
    // Given
    const tab = await setup();
    const stream = roundStreamId("creating");
    const created = roundCreated();
    await tab.hub.append(stream, created);
    const pending = Promise.withResolvers<RoundDetailResult>();
    tab.fetching.fetchRoundDetail.mockReturnValue(pending.promise);

    // When
    const refreshing = tab.refresh.refreshRound("creating");
    tab.hub.applySendResults(
      stream,
      [created.eventId],
      [
        {
          revision: 1,
          applied: true,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );
    pending.resolve(NOT_FOUND);
    await refreshing;

    // Then
    expect(tab.hub.record(stream).base).toBeUndefined();
  });

  it("未送信の操作は、見つからなくても保存に残る", async () => {
    // Given
    const tab = await setup();
    const stream = roundStreamId("r-1");
    await storeBase(tab, "r-1");
    await tab.hub.append(stream, roundUpdated());
    tab.fetching.fetchRoundDetail.mockResolvedValue(NOT_FOUND);

    // When
    await tab.refresh.refreshRound("r-1");

    // Then
    const stored = (await tab.hub.readStored()).get(stream);
    expect(stored?.base).toBeUndefined();
    expect(stored?.entries).toHaveLength(1);
  });
});

// 同期の世代は、実物の端末の保存と記録を通して確かめる。取得だけを差し替え、呼び手には世代を渡さない。
describe("同期の世代と取り直し", () => {
  const G1 = "11111111-1111-4111-8111-111111111111";
  const G2 = "22222222-2222-4222-8222-222222222222";
  const Kept = roundStreamId("kept");

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  const baseOf = (
    round: number,
    status: "in_progress" | "completed" = "in_progress",
    name = `版${round}`,
  ) => roundBase({ name, status, revisions: { round } });

  const generationOk = (data: string | null) =>
    ({ status: "ok", data }) as const;

  const roundsOk = (
    rounds: [string, RoundBaseRecord][],
    startedAt: number,
  ): FetchResult<FetchedRoundDetails> => ({
    status: "ok",
    data: {
      rounds: new Map(
        rounds.map(([id, base]) => [id, { base, startedAt, userId: "user-1" }]),
      ),
      startedAt,
      userId: "user-1",
    },
  });

  async function recordTab() {
    const store = createIndexedDbOpLogStore<SyncOperation, RoundBaseRecord>(
      roundStreamRules,
    );
    const hub = createRoundRecordHub({ store });
    hub.start("user-1");
    await hub.ready();
    return { hub, store };
  }

  // 世代G1を取り込み、G1で取得して保存した進行中のラウンドと、未送信の操作を持つ端末。
  async function deviceAtG1() {
    const tab = await recordTab();
    await tab.hub.adoptSyncGeneration(G1);
    await tab.hub.commit(Kept, baseOf(10), 10, "user-1", G1);
    await tab.hub.append(Kept, roundUpdated({ eventId: "unsent" }));
    const fetching = {
      fetchSyncGeneration: vi.fn<RoundFetching["fetchSyncGeneration"]>(
        async () => generationOk(G1),
      ),
      fetchRoundDetails: vi.fn<RoundFetching["fetchRoundDetails"]>(),
      fetchRoundDetail: vi.fn<RoundFetching["fetchRoundDetail"]>(),
    };
    const refresh = createRoundBaseRefreshing({
      hub: tab.hub,
      fetching: fetching as unknown as RoundFetching,
    });
    return { ...tab, fetching, refresh };
  }

  it("世代を読めたら取り込みを終えてから取得し、保存の対象と、メモリだけの古い写しの列をまとめて取り直す", async () => {
    // Given
    const tab = await deviceAtG1();
    // 完了のラウンドのベースは保存されず、メモリだけが持つ。
    await tab.hub.commit(
      roundStreamId("shown"),
      baseOf(7, "completed"),
      10,
      "user-1",
      G1,
    );
    tab.fetching.fetchSyncGeneration.mockResolvedValue(generationOk(G2));
    const generationsAtFetch: (string | null)[] = [];
    tab.fetching.fetchRoundDetails.mockImplementation(async () => {
      generationsAtFetch.push((await tab.store.loadAll("user-1")).generation);
      return roundsOk(
        [
          ["kept", baseOf(1)],
          ["shown", baseOf(2, "completed")],
        ],
        20,
      );
    });

    // When
    await tab.refresh.refreshAll();
    const saved = await tab.store.loadAll("user-1");

    // Then
    expect(generationsAtFetch).toEqual([G2]);
    expect(tab.fetching.fetchRoundDetails).toHaveBeenCalledExactlyOnceWith([
      "kept",
      "shown",
    ]);
    expect(tab.hub.record(Kept).base).toEqual({
      startedAt: 20,
      generation: G2,
      base: baseOf(1),
    });
    expect(tab.hub.record(roundStreamId("shown")).base).toEqual({
      startedAt: 20,
      generation: G2,
      base: baseOf(2, "completed"),
    });
    expect(saved.streams.get(Kept)?.base?.generation).toBe(G2);
    expect(tab.hub.staleStreams()).toEqual([]);
  });

  const lateRound = baseOf(20, "in_progress", "切り替え前の結果");

  it.each([
    { result: "ベース", rounds: [["kept", lateRound]] },
    { result: "返らないラウンド", rounds: [] },
  ] satisfies { result: string; rounds: [string, RoundBaseRecord][] }[])(
    "一括の取得の途中で世代が変わると、遅れた結果($result)は保存を変えず、記録は古い写しのまま次の取得の対象に残る",
    async ({ rounds }) => {
      // Given
      const tab = await deviceAtG1();
      const late = Promise.withResolvers<FetchResult<FetchedRoundDetails>>();
      tab.fetching.fetchRoundDetails.mockReturnValueOnce(late.promise);
      const refreshing = tab.refresh.refreshAll();
      await vi.waitFor(() =>
        expect(tab.fetching.fetchRoundDetails).toHaveBeenCalled(),
      );
      await tab.hub.adoptSyncGeneration(G2);
      const adopted = await tab.store.loadAll("user-1");

      // When
      late.resolve(roundsOk(rounds, 20));
      await refreshing;
      const saved = await tab.store.loadAll("user-1");
      const stale = tab.hub.record(Kept).base?.stale;
      tab.fetching.fetchSyncGeneration.mockResolvedValue(generationOk(G2));
      tab.fetching.fetchRoundDetails.mockResolvedValue(roundsOk([], 30));
      await tab.refresh.refreshAll();

      // Then
      expect(saved).toEqual(adopted);
      expect(adopted.generation).toBe(G2);
      expect(adopted.streams.get(Kept)?.base?.base).toEqual(baseOf(10));
      expect(stale).toBe(true);
      expect(tab.fetching.fetchRoundDetails).toHaveBeenLastCalledWith(["kept"]);
    },
  );

  it.each([
    {
      result: "ベース",
      fetched: {
        status: "ok",
        data: { base: lateRound, startedAt: 20, userId: "user-1" },
      },
    },
    {
      result: "見つからない",
      fetched: { status: "not-found", startedAt: 20, userId: "user-1" },
    },
  ] satisfies { result: string; fetched: RoundDetailResult }[])(
    "個別の取得の途中で世代が変わると、遅れた結果($result)は保存を変えず、記録は古い写しのまま次の取得の対象に残る",
    async ({ fetched }) => {
      // Given
      const tab = await deviceAtG1();
      const late = Promise.withResolvers<RoundDetailResult>();
      tab.fetching.fetchRoundDetail.mockReturnValueOnce(late.promise);
      const refreshing = tab.refresh.refreshRound("kept");
      await tab.hub.adoptSyncGeneration(G2);
      const adopted = await tab.store.loadAll("user-1");

      // When
      late.resolve(fetched);
      await refreshing;
      const saved = await tab.store.loadAll("user-1");

      // Then
      expect(saved).toEqual(adopted);
      expect(adopted.generation).toBe(G2);
      expect(adopted.streams.get(Kept)?.base?.base).toEqual(baseOf(10));
      expect(tab.hub.record(Kept).base?.stale).toBe(true);
      expect(tab.hub.staleStreams()).toEqual(["round:kept"]);
    },
  );

  it("世代を取り込んだ後に始めた個別の取得は、今の世代のベースとして保存する", async () => {
    // Given
    const tab = await deviceAtG1();
    await tab.hub.adoptSyncGeneration(G2);
    tab.fetching.fetchRoundDetail.mockResolvedValue({
      status: "ok",
      data: { base: baseOf(1), startedAt: 20, userId: "user-1" },
    });

    // When
    await tab.refresh.refreshRound("kept");
    const reread = await (await recordTab()).store.loadAll("user-1");

    // Then
    expect(reread.streams.get(Kept)?.base).toEqual({
      startedAt: 20,
      generation: G2,
      base: baseOf(1),
    });
    expect(tab.hub.staleStreams()).toEqual([]);
  });

  // 取得の約束と時間制限は実物にし、問い合わせの結果だけを差し替える。
  function realFetching(syncGeneration: RoundQueries["syncGeneration"]) {
    const clock = createManualClock(1000);
    const { sessionReader } = createFakeSessionReader();
    const queries = {
      syncGeneration,
      roundDetails: vi.fn(async () => ({
        status: "ok" as const,
        data: { rounds: [], targetFaces: [] },
      })),
    } as unknown as RoundQueries;
    const fetching = createRoundFetching({
      content: createContentFetcher({
        sessionReader,
        connectivity: createFakeConnectivity(),
        clock,
      }),
      queries,
      snapshots: { load: () => null, save: vi.fn(), update: vi.fn() },
      clock,
    });
    return { fetching, clock, queries };
  }

  it.each([
    {
      cause: "migrationの適用の前で表が無い",
      respond: async (): Promise<QueryOutcome<string | null>> => ({
        status: "failed",
      }),
    },
    {
      cause: "通信の失敗",
      respond: async (): Promise<QueryOutcome<string | null>> => ({
        status: "comm-failure",
      }),
    },
    {
      cause: "時間切れ",
      respond: () => new Promise<QueryOutcome<string | null>>(() => {}),
    },
  ])(
    "世代を読めなくても($cause)、世代と未送信の操作を残し、ラウンドの取得と反映は続ける",
    async ({ respond }) => {
      // Given
      const tab = await deviceAtG1();
      const real = realFetching(respond);
      const refresh = createRoundBaseRefreshing({
        hub: tab.hub,
        fetching: real.fetching,
      });

      // When
      const refreshing = refresh.refreshAll();
      await real.clock.advanceAsync(FETCH_TIMEOUT_MS);
      await refreshing;
      const saved = await tab.store.loadAll("user-1");

      // Then
      expect(real.queries.roundDetails).toHaveBeenCalledTimes(1);
      expect(saved.generation).toBe(G1);
      expect(tab.hub.record(Kept).base?.base).toBeNull();
      expect(tab.hub.record(Kept).items.map((item) => item.eventId)).toEqual([
        "unsent",
      ]);
      expect(saved.streams.get(Kept)?.entries.map((e) => e.eventId)).toEqual([
        "unsent",
      ]);
    },
  );

  it("前の取り直しに失敗した古い写しは、同じ世代の次の一括の取得でも対象になり、成功で今の写しになる", async () => {
    // Given
    const tab = await deviceAtG1();
    tab.fetching.fetchSyncGeneration.mockResolvedValue(generationOk(G2));
    tab.fetching.fetchRoundDetails.mockResolvedValueOnce({
      status: "error",
      reason: "failed",
    });
    await tab.refresh.refreshAll();
    const staleAfterFailure = tab.hub.staleStreams();
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      roundsOk([["kept", baseOf(1)]], 20),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(staleAfterFailure).toEqual(["round:kept"]);
    expect(tab.fetching.fetchRoundDetails).toHaveBeenLastCalledWith(["kept"]);
    expect(tab.hub.staleStreams()).toEqual([]);
    expect(tab.hub.record(Kept).base).toEqual({
      startedAt: 20,
      generation: G2,
      base: baseOf(1),
    });
  });
});

// 旧本番を使い続ける書き戻しは、同期の世代を変えない。版が進んだ取得を、端末が持つ写しより新しい状態として取り込む。
describe("所有者の番号を外した書き戻しの取り込み(同期の世代は同じ)", () => {
  const generation = "11111111-1111-4111-8111-111111111111";
  const Stream = roundStreamId("round-1");

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  it.each([{ path: "一括の取り直し" }, { path: "個別の取り直し" }])(
    "$pathは、所有者の番号が外れ矢が論理削除された状態を記録と保存へ取り込み、未送信の操作を残す",
    async ({ path }) => {
      // Given
      const store = createIndexedDbOpLogStore<SyncOperation, RoundBaseRecord>({
        ...roundStreamRules,
        // 完了のラウンドの保存も確かめるため、保持の対象にする。
        keeps: () => true,
      });
      const hub = createRoundRecordHub({ store });
      hub.start("user-1");
      await hub.ready();
      await hub.adoptSyncGeneration(generation);
      await hub.commit(Stream, baseBeforeWriteback(), 10, "user-1", generation);
      await hub.append(Stream, roundUpdated({ eventId: "unsent" }));
      const after = baseAfterWriteback();
      const fetched = { base: after, startedAt: 20, userId: "user-1" };
      const refresh = createRoundBaseRefreshing({
        hub,
        fetching: {
          fetchSyncGeneration: async () => ({
            status: "ok",
            data: generation,
          }),
          fetchRoundDetails: async () => ({
            status: "ok",
            data: {
              rounds: new Map([["round-1", fetched]]),
              startedAt: 20,
              userId: "user-1",
            },
          }),
          fetchRoundDetail: async () => ({ status: "ok", data: fetched }),
        } as unknown as RoundFetching,
      });

      // When
      await (path === "一括の取り直し"
        ? refresh.refreshAll()
        : refresh.refreshRound("round-1"));
      const saved = (await store.loadAll("user-1")).streams.get(Stream);

      // Then
      expect(hub.syncGeneration()).toBe(generation);
      expect(hub.record(Stream).base).toEqual({
        startedAt: 20,
        generation,
        base: after,
      });
      expect(hub.record(Stream).base?.base?.tables.owners).toEqual([
        { user_id: "user-1", shooter_number: 1, name: null },
        { user_id: "user-2", shooter_number: null, name: null },
      ]);
      expect(
        hub.record(Stream).base?.base?.tables.shots.map((s) => s.disabled),
      ).toEqual([false, true]);
      expect(saved?.base?.base).toEqual(after);
      expect(saved?.entries.map((entry) => entry.eventId)).toEqual(["unsent"]);
      expect(hub.record(Stream).items.map((item) => item.eventId)).toEqual([
        "unsent",
      ]);
    },
  );
});
