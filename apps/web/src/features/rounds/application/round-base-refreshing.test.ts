import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIndexedDbOpLogStore } from "@/lib/local-op-log/infrastructure/indexeddb-op-log-store";
import type { FetchResult } from "../domain/fetch-status";
import type { RoundBaseRecord } from "../domain/round-base";
import {
  roundBase,
  roundCreated,
  roundDisabled,
  roundUpdated,
} from "../domain/round-op-test-helpers";
import { operationsOf } from "../domain/round-record";
import { roundStreamRules } from "../domain/round-retention";
import { deriveRoundState } from "../domain/round-view";
import {
  baseAfterWriteback,
  baseBeforeWriteback,
} from "../domain/round-writeback-test-helpers";
import { roundStreamId, type SyncOperation } from "../domain/sync-events";
import { createRoundBaseRefreshing } from "./round-base-refreshing";
import type { FetchedRoundDetails, RoundFetching } from "./round-fetching";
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
  userId: "user-1",
} as const;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function detail(
  status: "in_progress" | "completed",
  overrides: Partial<FetchedRoundDetail> = {},
): FetchedRoundDetail {
  return {
    base: roundBase({ status }),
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
    data: { rounds: new Map(rounds), userId },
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
    "user-1",
    [],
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
    expect(tab.hub.record(roundStreamId("in-progress")).base).toEqual(
      detail("in_progress").base,
    );
    expect(tab.hub.record(roundStreamId("kept")).base).toEqual(
      detail("completed").base,
    );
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
      "user-1",
      [],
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
    expect(tab.hub.record(roundStreamId("gone")).base).toBeNull();
    expect(tab.hub.record(roundStreamId("kept")).base).not.toBeNull();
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
    expect(tab.hub.record(stream).base).toBeNull();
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
    expect(tab.hub.record(roundStreamId("gone")).base).toBeNull();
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
    expect(tab.hub.record(roundStreamId("kept")).base).toEqual(
      detail("completed").base,
    );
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
    expect(tab.hub.record(roundStreamId("kept")).base).toEqual(
      detail("completed").base,
    );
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
    expect(tab.hub.record(roundStreamId("r-1")).base).toEqual(
      detail("in_progress").base,
    );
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
    expect(tab.hub.record(roundStreamId("r-1")).base).toBeNull();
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
    expect(tab.hub.record(stream).base).toBeNull();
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
    expect(tab.hub.record(stream).base).toBeNull();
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

// 取得の結果は、端末の写しと確定済みの操作の内容によらず、サーバーの内容として置き換える。端末の保存と記録は実物を使い、取得だけを差し替える。
describe("サーバーの内容による置き換え", () => {
  const Stream = roundStreamId("round-1");

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
  });

  function openTab(
    store = createIndexedDbOpLogStore<SyncOperation, RoundBaseRecord>(
      roundStreamRules,
    ),
  ) {
    const hub = createRoundRecordHub({ store });
    hub.start("user-1");
    const fetching = {
      fetchRoundDetails: vi.fn<RoundFetching["fetchRoundDetails"]>(),
      fetchRoundDetail: vi.fn<RoundFetching["fetchRoundDetail"]>(),
    };
    const refresh = createRoundBaseRefreshing({
      hub,
      fetching: fetching as unknown as RoundFetching,
    });
    return { hub, store, fetching, refresh };
  }

  // 画面と同じ導出で、記録の状態を求める。
  function shown(hub: ReturnType<typeof openTab>["hub"]) {
    const record = hub.record(Stream);
    const state = deriveRoundState(record.base, operationsOf(record), []);
    return (
      state && {
        name: state.roundConfig.name,
        date: state.roundConfig.roundDate,
      }
    );
  }

  // 保存を新しく読み直した記録の、画面の状態。
  async function shownAfterReload(store: ReturnType<typeof openTab>["store"]) {
    const reloaded = openTab(store);
    await reloaded.hub.ready();
    return shown(reloaded.hub);
  }

  const confirmedName = roundUpdated({
    eventId: "confirmed",
    changes: { name: "確定した名前" },
  });
  const unsentDate = roundUpdated({
    eventId: "unsent",
    changes: { roundDate: "2026-10-01" },
  });
  const serverBase = (name = "戻したサーバー") => roundBase({ name });
  const fetchedBase = (base: RoundBaseRecord) => ({
    base,
    userId: "user-1",
  });
  const confirm = (hub: ReturnType<typeof openTab>["hub"], eventId: string) =>
    hub.applySendResults(
      Stream,
      [eventId],
      [
        {
          revision: 9,
          applied: true,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );

  // 端末の写しと、確定済みの名前の変更と、未送信の日付の変更を持つ端末。
  async function deviceWithConfirmed() {
    const tab = openTab();
    await tab.hub.ready();
    await tab.hub.commit(
      Stream,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    await tab.hub.append(Stream, confirmedName);
    await tab.hub.append(Stream, unsentDate);
    confirm(tab.hub, "confirmed");
    return tab;
  }

  it.each([{ path: "一括の取り直し" }, { path: "個別の取り直し" }])(
    "$pathは、サーバーが巻き戻っているとき、取得の後の表示と保存を読み直した内容を、巻き戻したサーバーの内容にし、未送信の操作は残す",
    async ({ path }) => {
      // Given
      const tab = await deviceWithConfirmed();
      const rolledBack = fetchedBase(serverBase());
      tab.fetching.fetchRoundDetails.mockResolvedValue({
        status: "ok",
        data: { rounds: new Map([["round-1", rolledBack]]), userId: "user-1" },
      });
      tab.fetching.fetchRoundDetail.mockResolvedValue({
        status: "ok",
        data: rolledBack,
      });

      // When
      await (path === "一括の取り直し"
        ? tab.refresh.refreshAll()
        : tab.refresh.refreshRound("round-1"));

      // Then
      const expected = { name: "戻したサーバー", date: "2026-10-01" };
      expect(shown(tab.hub)).toEqual(expected);
      expect(await shownAfterReload(tab.store)).toEqual(expected);
    },
  );

  it("一括の取り直しの取得の応答を待つ間に確定した操作は、取得の後も表示に重なる", async () => {
    // Given
    const tab = openTab();
    await tab.hub.ready();
    await tab.hub.commit(
      Stream,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    await tab.hub.append(Stream, confirmedName);
    const response = Promise.withResolvers<FetchResult<FetchedRoundDetails>>();
    tab.fetching.fetchRoundDetails.mockReturnValue(response.promise);

    // When
    const refreshing = tab.refresh.refreshAll();
    await vi.waitFor(() =>
      expect(tab.fetching.fetchRoundDetails).toHaveBeenCalled(),
    );
    confirm(tab.hub, "confirmed");
    response.resolve({
      status: "ok",
      data: {
        rounds: new Map([["round-1", fetchedBase(serverBase())]]),
        userId: "user-1",
      },
    });
    await refreshing;

    // Then
    expect(shown(tab.hub)?.name).toBe("確定した名前");
    expect((await shownAfterReload(tab.store))?.name).toBe("確定した名前");
  });

  it("別のタブが確定した操作は、サーバーが巻き戻っていれば、一括の取り直しの後の表示に重ならない", async () => {
    // Given
    const store = createIndexedDbOpLogStore<SyncOperation, RoundBaseRecord>(
      roundStreamRules,
    );
    const first = openTab(store);
    await first.hub.ready();
    await first.hub.commit(
      Stream,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    const second = openTab(store);
    await second.hub.ready();
    await second.hub.append(Stream, confirmedName);
    confirm(second.hub, "confirmed");
    // 別のタブの確定の印が、保存に書かれるまで待つ。
    await vi.waitFor(async () => {
      const entries = (await store.loadAll("user-1")).get(Stream)?.entries;
      expect(entries?.[0].ackedRevision).toBe(9);
    });
    first.fetching.fetchRoundDetails.mockResolvedValue({
      status: "ok",
      data: {
        rounds: new Map([["round-1", fetchedBase(serverBase())]]),
        userId: "user-1",
      },
    });

    // When
    await first.refresh.refreshAll();

    // Then
    expect(await shownAfterReload(store)).toMatchObject({
      name: "戻したサーバー",
    });
  });
});

// 旧本番を使い続ける書き戻しで、所有者の番号が外れ矢が論理削除されたサーバーの状態を、端末の写しとして取り込む。
describe("所有者の番号を外した書き戻しの取り込み", () => {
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
      await hub.commit(Stream, baseBeforeWriteback(), "user-1", []);
      await hub.append(Stream, roundUpdated({ eventId: "unsent" }));
      const after = baseAfterWriteback();
      const fetched = { base: after, userId: "user-1" };
      const refresh = createRoundBaseRefreshing({
        hub,
        fetching: {
          fetchRoundDetails: async () => ({
            status: "ok",
            data: { rounds: new Map([["round-1", fetched]]), userId: "user-1" },
          }),
          fetchRoundDetail: async () => ({ status: "ok", data: fetched }),
        } as unknown as RoundFetching,
      });

      // When
      await (path === "一括の取り直し"
        ? refresh.refreshAll()
        : refresh.refreshRound("round-1"));
      const saved = (await store.loadAll("user-1")).get(Stream);

      // Then
      expect(hub.record(Stream).base).toEqual(after);
      expect(hub.record(Stream).base?.tables.owners).toEqual([
        { user_id: "user-1", shooter_number: 1, name: null },
        { user_id: "user-2", shooter_number: null, name: null },
      ]);
      expect(
        hub.record(Stream).base?.tables.shots.map((s) => s.disabled),
      ).toEqual([false, true]);
      expect(saved?.base).toEqual(after);
      expect(saved?.entries.map((entry) => entry.eventId)).toEqual(["unsent"]);
      expect(hub.record(Stream).items.map((item) => item.eventId)).toEqual([
        "unsent",
      ]);
    },
  );
});
