// 履歴の手続きの、テストの準備。土台(保存、取得の手続き、時計、通信の状態)は実物か土台の偽物を使い、サーバーの接続、チームの照会、ラウンドの生成物を偽物にする。
import { vi } from "vitest";
import { createContentFetcher, type FetchResult } from "@/action";
import {
  createFakeSignedInReader,
  type FakeSessionReading,
} from "@/action/signed-in-reader-test-helpers";
import type { TargetFaceOption } from "@/rounds";
import { seedTargetFace } from "@/rounds/rules/target-face-test-helpers";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import type { People } from "@/teams";
import type { RoundExportItem } from "./csv";
import { exportDistance, exportEnd, exportItem } from "./csv-item-test-helpers";
import { createHistory, type HistoryDeps } from "./history";
import type { HistoryDatabase } from "./history-queries";

export const USER = "user-1";

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });

type RpcArgs = Record<string, unknown>;
type Rpc = (name: string, args: RpcArgs) => Promise<DbResponse>;

// 出力の1項目。名前は`名前-<ラウンドID>`で、70mの1距離に10点の矢が1本ある。
export function exportItemOf(roundId: string): RoundExportItem {
  return exportItem({
    name: `名前-${roundId}`,
    distances: [
      exportDistance(1, {
        targetFaceId: seedTargetFace("A1").id,
        shots: exportEnd(1, ["10"]),
      }),
    ],
  });
}

export type ExportEntry = { id: string; item: RoundExportItem };

// ラウンド単位の出力の対象。項目のIDはラウンドのID。
export function exportEntries(count: number): ExportEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `r${index}`,
    item: exportItemOf(`r${index}`),
  }));
}

// 出力の関数の偽の応答。初回は対象の全てのIDと先頭の`p_limit`件を、続きは指定したIDの項目を返す。
export function exportResponder(entries: readonly ExportEntry[]) {
  const byId = new Map(entries.map((entry) => [entry.id, entry.item]));
  const all = entries.map((entry) => entry.id);
  return (args: RpcArgs): DbResponse => {
    const ids = args.p_ids as string[] | null;
    const limit = args.p_limit as number;
    return ok({
      ids: ids === null ? all : [],
      items: (ids ?? all.slice(0, limit)).flatMap((id) => byId.get(id) ?? []),
    });
  };
}

// 一覧の関数の偽の応答(ラウンド単位)。項目のIDだけを持つ、完了したラウンドの1ページ。
export function listResponse(ids: readonly string[], after: unknown = null) {
  return ok({
    rounds: ids.map((id) => ({
      id,
      name: id,
      date: "2026-09-15",
      format: "outdoor",
      bow_type: "recurve",
      total: 0,
      distances: [],
      owned: true,
      owner_names: [],
    })),
    after,
  });
}

type Options = {
  // 関数の呼び出しへの応答。既定は、一覧は空のページ、出力は1件。
  rpc?: Rpc;
  readings?: FakeSessionReading[];
  offline?: boolean;
  here?: string;
  people?: () => Promise<FetchResult<People>>;
  faces?: () => Promise<FetchResult<TargetFaceOption[]>>;
  // 時計の開始(UTCのミリ秒)と時差(分)。
  now?: number;
  utcOffsetMinutes?: number;
};

// 生成関数へ渡す依存と、その観測の口。
export function historyDepsOf(options: Options = {}) {
  const connectivity = createFakeConnectivity(options.offline ?? false);
  const clock = createManualClock(
    options.now ?? 0,
    options.utcOffsetMinutes ?? 0,
  );
  const { sessionReader } = createFakeSignedInReader(options.readings);
  const responder = exportResponder(exportEntries(1));
  const rpc = vi.fn<Rpc>(
    options.rpc ??
      (async (name, args) =>
        name === "rounds_export" ? responder(args) : listResponse([])),
  );
  const navigation = createFakePageNavigation({ here: options.here });
  const accessListeners = new Set<() => void>();
  const fetchPeople = vi.fn(
    options.people ??
      (async (): Promise<FetchResult<People>> => ({
        status: "ok",
        data: { selfId: USER, teams: [] },
      })),
  );
  const fetchTargetFaces = vi.fn(
    options.faces ??
      (async (): Promise<FetchResult<TargetFaceOption[]>> => ({
        status: "ok",
        data: [seedTargetFace("A1")],
      })),
  );
  const deps: HistoryDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    database: { rpc } as unknown as HistoryDatabase,
    pageNavigation: navigation.pageNavigation,
    connectivity,
    clock,
    teams: { fetchPeople },
    rounds: {
      onAccessChanged(listener) {
        accessListeners.add(listener);
        return () => accessListeners.delete(listener);
      },
      fetchTargetFaces,
    },
  };
  return {
    deps,
    rpc,
    connectivity,
    clock,
    navigation,
    fetchPeople,
    fetchTargetFaces,
    // 読める範囲が変わった通知を出す。
    changeAccess: () => {
      for (const listener of accessListeners) listener();
    },
  };
}

export function setupHistory(options: Options = {}) {
  const rig = historyDepsOf(options);
  return { ...rig, history: createHistory(rig.deps) };
}
