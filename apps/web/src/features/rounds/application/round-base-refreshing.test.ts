import { describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { RoundBaseRecord } from "../domain/round-base";
import {
  roundBase,
  roundCreated,
  roundDisabled,
  roundUpdated,
} from "../domain/round-op-test-helpers";
import { operationsOf } from "../domain/round-record";
import { baseOfServerRound, type ServerRound } from "../domain/round-tables";
import { deriveRoundState } from "../domain/round-view";
import type { SyncOperation } from "../domain/sync-events";
import { createRoundBaseRefreshing } from "./round-base-refreshing";
import type { FetchedRoundDetails, RoundFetching } from "./round-fetching";
import { createRoundRecordHub } from "./round-record-hub";
import {
  appliedResult,
  createTestRoundHub,
  createTestRoundStore,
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

const ROUND_ID = "round-1";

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

// 取得の順序は別のテストで確かめるため、取得の約束を差し替える。端末の記録と保存は実物を使う。
async function setup() {
  const { hub } = createTestRoundHub();
  hub.start("user-1");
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

// 端末に、取得して保存した入力中のベースを持つ列を作る(保持の規則で保存に残る)。
async function storeBase(
  tab: Awaited<ReturnType<typeof setup>>,
  roundId: string,
) {
  await tab.hub.commit(roundId, detail("in_progress").base, "user-1", []);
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
    expect(tab.hub.record("in-progress").base).toEqual(
      detail("in_progress").base,
    );
    expect(tab.hub.record("kept").base).toEqual(detail("completed").base);
  });

  it("未反映の操作がない読むだけのベースを反映したラウンドは、端末に保存せず、取得にIDを渡さない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "owned");
    const teammate = detail("in_progress").base;
    await tab.hub.commit(
      "teammate",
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
    expect([...(await tab.hub.readStored()).keys()]).toEqual(["owned"]);
  });

  it("取得が返さなかった保持のラウンドは、保存を消し、記録を削除済みにする", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "gone");
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockResolvedValue(
      fetchedOf([["kept", detail("in_progress")]]),
    );

    // When
    await tab.refresh.refreshAll();

    // Then
    expect(tab.hub.record("gone").base).toBeNull();
    expect(tab.hub.record("kept").base).not.toBeNull();
    const stored = await tab.hub.readStored();
    expect(stored.has("gone")).toBe(false);
    expect(stored.has("kept")).toBe(true);
  });

  it("二重の削除の後に、サーバーから返らないラウンドは、削除の操作が列から外れても記録は削除済みのままで保存に何も残らず、再表示されない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, ROUND_ID);
    await tab.hub.append(ROUND_ID, roundDisabled());
    tab.fetching.fetchRoundDetails.mockResolvedValue(fetchedOf([]));

    // When
    await tab.refresh.refreshAll();
    tab.hub.applySendResults(
      ROUND_ID,
      [roundDisabled().eventId],
      [{ applied: false, appliedFields: null, hasRejectedFields: false }],
    );
    await flush();

    // Then
    expect(tab.hub.record(ROUND_ID).base).toBeNull();
    expect(tab.hub.record(ROUND_ID).items).toEqual([]);
    expect((await tab.hub.readStored()).has(ROUND_ID)).toBe(false);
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
    vi.spyOn(tab.hub, "commit").mockImplementation(async (roundId, ...rest) => {
      if (roundId === "gone") await release.promise;
      return commit(roundId, ...rest);
    });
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
    expect(tab.hub.record("gone").base).toBeNull();
  });

  it("取得が失敗したときは、ベースも削除の印も変えず、拒否しない", async () => {
    // Given
    const tab = await setup();
    await storeBase(tab, "kept");
    tab.fetching.fetchRoundDetails.mockResolvedValue({
      status: "error",
    } satisfies FetchResult<FetchedRoundDetails>);

    // When
    const refreshing = tab.refresh.refreshAll();

    // Then
    await expect(refreshing).resolves.toBeUndefined();
    expect(tab.hub.record("kept").base).toEqual(detail("in_progress").base);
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
    expect(tab.hub.record("r-1").base).toEqual(detail("in_progress").base);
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
    });
    const error = await tab.refresh.refreshRound("r-3");

    // Then
    expect(missing).toEqual({ status: "not-found" });
    expect(offline).toEqual({ status: "offline" });
    expect(error).toEqual({ status: "error" });
    expect(tab.hub.record("r-1").base).toBeNull();
    expect(tab.hub.record("r-2").base).toBeUndefined();
    expect(tab.hub.record("r-3").base).toBeUndefined();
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
    expect(tab.hub.record("r-1").base).toBeNull();
    expect((await tab.hub.readStored()).has("r-1")).toBe(false);
  });

  it("未確定の作成だけが起点のラウンドは、見つからなくても書かない", async () => {
    // Given
    const tab = await setup();
    const roundId = "creating";
    await tab.hub.append(roundId, roundCreated());
    tab.fetching.fetchRoundDetail.mockResolvedValue(NOT_FOUND);

    // When
    await tab.refresh.refreshRound(roundId);

    // Then
    expect(tab.hub.record(roundId).base).toBeUndefined();
    expect(tab.hub.record(roundId).items).toHaveLength(1);
  });

  it("取得の開始時点で未確定なら、取得中に作成が確定しても書かない", async () => {
    // Given
    const tab = await setup();
    const roundId = "creating";
    const created = roundCreated();
    await tab.hub.append(roundId, created);
    const pending = Promise.withResolvers<RoundDetailResult>();
    tab.fetching.fetchRoundDetail.mockReturnValue(pending.promise);

    // When
    const refreshing = tab.refresh.refreshRound(roundId);
    tab.hub.applySendResults(
      roundId,
      [created.eventId],
      [
        {
          applied: true,
          appliedFields: null,
          hasRejectedFields: false,
        },
      ],
    );
    pending.resolve(NOT_FOUND);
    await refreshing;

    // Then
    expect(tab.hub.record(roundId).base).toBeUndefined();
  });
});

// 取得の結果は、端末の写しと確定済みの操作の内容によらず、サーバーの内容として置き換える。端末の保存と記録は実物を使い、取得だけを差し替える。
describe("サーバーの内容による置き換え", () => {
  function openTab(store = createTestRoundStore()) {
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
    const record = hub.record(ROUND_ID);
    const state = deriveRoundState(record.base, operationsOf(record));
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
  const confirm = (
    hub: ReturnType<typeof openTab>["hub"],
    operation: SyncOperation,
  ) =>
    hub.applySendResults(
      ROUND_ID,
      [operation.eventId],
      [appliedResult(operation)],
    );

  // 端末の写しと、確定済みの名前の変更と、未送信の日付の変更を持つ端末。
  async function deviceWithConfirmed() {
    const tab = openTab();
    await tab.hub.ready();
    await tab.hub.commit(
      ROUND_ID,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    await tab.hub.append(ROUND_ID, confirmedName);
    await tab.hub.append(ROUND_ID, unsentDate);
    confirm(tab.hub, confirmedName);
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
      ROUND_ID,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    await tab.hub.append(ROUND_ID, confirmedName);
    const response = Promise.withResolvers<FetchResult<FetchedRoundDetails>>();
    tab.fetching.fetchRoundDetails.mockReturnValue(response.promise);

    // When
    const refreshing = tab.refresh.refreshAll();
    await vi.waitFor(() =>
      expect(tab.fetching.fetchRoundDetails).toHaveBeenCalled(),
    );
    confirm(tab.hub, confirmedName);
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
    const store = createTestRoundStore();
    const first = openTab(store);
    await first.hub.ready();
    await first.hub.commit(
      ROUND_ID,
      roundBase({ name: "端末の写し" }),
      "user-1",
      [],
    );
    const second = openTab(store);
    await second.hub.ready();
    await second.hub.append(ROUND_ID, confirmedName);
    confirm(second.hub, confirmedName);
    // 別のタブの確定の印が、保存に書かれるまで待つ。
    await vi.waitFor(async () => {
      const entries = (await store.loadAll("user-1")).get(ROUND_ID)?.entries;
      expect(entries?.[0].confirmedFields).toEqual(["name"]);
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

const writebackShot = (shotNumber: number, shooterNumber: number) => ({
  distance_id: "d-1",
  end_number: 1,
  shot_number: shotNumber,
  shooter_number: shooterNumber,
  score_str: "9",
  score_int: 9,
});

function serverRound(
  owners: ServerRound["owners"],
  shots: ServerRound["distances"][number]["shots"],
): ServerRound {
  return {
    id: "round-1",
    name: "午前練習",
    date: "2026-09-15",
    format: "outdoor",
    bow_type: "recurve",
    status: "completed",
    owners,
    distances: [
      {
        id: "d-1",
        position_key: "a",
        distance: 70,
        total_ends: 12,
        arrows_per_end: 3,
        target_face_id: "face-1",
        is_marked: true,
        shots,
      },
    ],
  };
}

const owner = (userId: string, shooterNumber: number | null) => ({
  user_id: userId,
  shooter_number: shooterNumber,
  created_at: "2026-09-15T00:00:00+00:00",
  users: null,
});

// 書き戻しの前。所有者のuser-2は射手の番号2を持ち、矢2がある。
const baseBeforeWriteback = () =>
  baseOfServerRound(
    serverRound(
      [owner("user-1", 1), owner("user-2", 2)],
      [writebackShot(1, 1), writebackShot(2, 2)],
    ),
    "user-1",
  );

// user-2の番号が正に無い範囲を書き戻した後(recovery/procedures/04_repair.md の5の規則)。所有者は残って番号が外れ、矢は消える。
const baseAfterWriteback = () =>
  baseOfServerRound(
    serverRound(
      [owner("user-1", 1), owner("user-2", null)],
      [writebackShot(1, 1)],
    ),
    "user-1",
  );

// 旧本番を使い続ける書き戻しで、所有者の番号が外れ矢が消されたサーバーの状態を、端末の写しとして取り込む。
describe("所有者の番号を外した書き戻しの取り込み", () => {
  it.each([{ path: "一括の取り直し" }, { path: "個別の取り直し" }])(
    "$pathは、所有者の番号が外れ矢が消された状態を記録と保存へ取り込み、未送信の操作を残す",
    async ({ path }) => {
      // Given
      const store = createTestRoundStore();
      const hub = createRoundRecordHub({ store });
      hub.start("user-1");
      await hub.ready();
      await hub.commit(ROUND_ID, baseBeforeWriteback(), "user-1", []);
      await hub.append(ROUND_ID, roundUpdated({ eventId: "unsent" }));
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
      const saved = (await store.loadAll("user-1")).get(ROUND_ID);

      // Then
      expect(hub.record(ROUND_ID).base).toEqual(after);
      expect(hub.record(ROUND_ID).base?.tables.owners).toEqual([
        { user_id: "user-1", shooter_number: 1, name: null },
        { user_id: "user-2", shooter_number: null, name: null },
      ]);
      expect(
        hub.record(ROUND_ID).base?.tables.shots.map((s) => s.shot_number),
      ).toEqual([1]);
      expect(saved?.base).toEqual(after);
      expect(saved?.entries.map((entry) => entry.eventId)).toEqual(["unsent"]);
      expect(hub.record(ROUND_ID).items.map((item) => item.eventId)).toEqual([
        "unsent",
      ]);
    },
  );
});
