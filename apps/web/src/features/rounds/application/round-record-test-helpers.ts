import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import type { SyncOperation } from "../domain/sync-events";
import type { TargetFaceOption } from "../domain/target-face";
import { createIndexedDbOpLogStore } from "../infrastructure/indexeddb-op-log-store";
import { createFakeUniqueIds } from "./fake-unique-ids-test-helpers";
import { createHistoryLoading } from "./history-loading";
import type { RoundTransport, SendOutcome } from "./op-sender";
import { createRoundBaseRefreshing } from "./round-base-refreshing";
import { createRoundEditing } from "./round-editing";
import type { RoundFetching } from "./round-fetching";
import { createRoundRecordHub } from "./round-record-hub";
import { createRoundWindow } from "./round-window";

// 空の端末の保存(実物)。IndexedDBはfake-indexeddbで代替し、作るたびに空のDBにする。2つのハブで共有すると、2つのタブを表す。
export function createTestRoundStore() {
  globalThis.indexedDB = new IDBFactory();
  return createIndexedDbOpLogStore();
}

// 保存先を共有できる、ラウンドの端末の記録。同じ保存先で2つ作ると、2つのタブを表す。
export function createTestRoundHub(
  shared: { store?: ReturnType<typeof createTestRoundStore> } = {},
) {
  const store = shared.store ?? createTestRoundStore();
  const hub = createRoundRecordHub({ store });
  return { hub, store };
}

// ラウンドの状態と変更の方法。記録のハブと端末の保存は実物で、取得の順序は差し替える。
// 画面のテストと、ラウンドの状態のテストが使う。
export function createTestRounds(
  options: {
    offline?: boolean;
    savedFaces?: TargetFaceOption[] | null;
    // falseのとき、記録のハブを起動しない(テストが起動する)。
    start?: boolean;
  } = {},
) {
  const { hub, store: opLog } = createTestRoundHub();
  const clock = createManualClock();
  const connectivity = createFakeConnectivity(options.offline);
  const fetching = {
    fetchRoundDetail: vi.fn(),
    fetchRoundDetails: vi.fn(),
    fetchTargetFaces: vi.fn(),
    fetchRoundsList: vi.fn(),
    fetchHistoryPeople: vi.fn(),
    fetchPresets: vi.fn(),
    savedTargetFaces: vi.fn(() => options.savedFaces ?? null),
  };
  const { ids } = createFakeUniqueIds({ prefix: "event" });
  const editing = createRoundEditing({ hub, ids });
  const refreshing = createRoundBaseRefreshing({
    hub,
    fetching: fetching as unknown as RoundFetching,
  });
  const roundWindow = createRoundWindow({
    hub,
    fetching: fetching as unknown as RoundFetching,
    refresh: refreshing,
    editing,
    connectivity,
  });
  const list = createHistoryLoading({
    hub,
    fetching: fetching as unknown as RoundFetching,
  });
  if (options.start !== false) {
    hub.start("user-1");
  }
  return {
    roundWindow,
    refreshing,
    list,
    hub,
    opLog,
    clock,
    connectivity,
    fetching,
    editing,
  };
}

// 手動で結果を返せる、書き込みの転送。送った要求が`sent`に並び、テストが結果を返す。
export function createManualTransport() {
  const sent: {
    eventIds: string[];
    operations: SyncOperation[];
    resolve: (outcome: SendOutcome) => void;
  }[] = [];
  const transport: RoundTransport = {
    send: vi.fn(
      (entries: { eventId: string; operation: SyncOperation }[]) =>
        new Promise<SendOutcome>((resolve) => {
          sent.push({
            eventIds: entries.map((entry) => entry.eventId),
            operations: entries.map((entry) => entry.operation),
            resolve,
          });
        }),
    ),
  };
  return { transport, sent };
}

// 操作が全項目で効いたときにサーバーが返す、効いた項目。
// 項目に分ける更新(update_round・update_distance)は送った差分のRPCのキー名を返し、それ以外の操作はnullを返す。
function appliedFieldsOf(operation: SyncOperation): string[] | null {
  if (operation.type === "round.updated") {
    const { changes } = operation;
    return Object.entries({
      name: changes.name,
      date: changes.roundDate,
      format: changes.format,
      bow_type: changes.bowType,
      status: changes.status,
    })
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }
  if (operation.type === "distance.updated") {
    const { changes } = operation;
    return Object.entries({
      distance: changes.distance,
      is_marked: changes.isMarked,
      config: changes.config,
    })
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
  }
  return null;
}

// 操作が全項目で効いた判定結果。
export function appliedResult(operation: SyncOperation) {
  return {
    applied: true,
    appliedFields: appliedFieldsOf(operation),
    hasRejectedFields: false,
  };
}

// 送った全ての操作が効いた応答。
export function appliedOutcome(
  operations: readonly SyncOperation[],
): SendOutcome {
  return { ok: true, results: operations.map(appliedResult) };
}
