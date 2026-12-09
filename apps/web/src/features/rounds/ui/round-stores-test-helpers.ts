import type { ComponentProps } from "react";
import { vi } from "vitest";
import { createBrowserPageNavigation } from "@/lib/page-navigation/infrastructure/browser-page-navigation";
import { createFakeHistoryViewMemory } from "../application/fake-history-view-memory-test-helpers";
import { createHistoryPagesMemory } from "../application/history-pages-memory";
import type { RoundScreen, RoundWindow } from "../application/round-window";
import type { DetailView } from "../domain/fetch-status";
import type {
  DistanceListItem,
  LocalRoundsList,
  RoundListItem,
} from "../domain/round-list";
import type { RoundState } from "../domain/round-tables";
import type { RoundProceduresProvider } from "./rounds-context";

// 通信の復帰の合図を、テストが起こす。
// 契約(whenOnline: 今オンラインなら直ちに1回、オフラインなら次の復帰で1回。返す関数で取り消せる)は、実物と同じにする。
function createFakeWaiting() {
  const state = { offline: false };
  const waitingForOnline = new Set<() => void>();
  const cancelled = { online: 0 };

  return {
    whenOnline: vi.fn((listener: () => void) => {
      if (!state.offline) {
        listener();
        return vi.fn();
      }
      waitingForOnline.add(listener);
      return () => {
        if (waitingForOnline.delete(listener)) cancelled.online += 1;
      };
    }),
    // 以降のwhenOnlineを、オフラインの扱い(復帰まで呼ばない)にする。
    goOffline() {
      state.offline = true;
    },
    // 通信が戻る。待っているlistenerを1回ずつ呼ぶ。
    returnOnline() {
      state.offline = false;
      for (const listener of [...waitingForOnline]) {
        waitingForOnline.delete(listener);
        listener();
      }
    },
    // 取り消された数。
    online: { cancelled: () => cancelled.online },
  };
}

// 画面のテストが使う、偽の窓口。詳細の画面の状態と端末内の入力中一覧を、テストが設定して通知する。
export function createFakeRoundWindow() {
  let local: LocalRoundsList | null = null;
  const localListeners = new Set<() => void>();
  const views = new Map<string, DetailView<RoundScreen>>();
  const listeners = new Map<string, Set<() => void>>();
  const loading: DetailView<RoundScreen> = { status: "loading" };
  const roundWindow = {
    watch: vi.fn((roundId: string, listener: () => void) => {
      const set = listeners.get(roundId) ?? new Set();
      set.add(listener);
      listeners.set(roundId, set);
      return () => {
        set.delete(listener);
      };
    }),
    view: vi.fn((roundId: string) => views.get(roundId) ?? loading),
    retry: vi.fn(),
    append: vi.fn(),
    watchLocalList: vi.fn((listener: () => void) => {
      localListeners.add(listener);
      return () => {
        localListeners.delete(listener);
      };
    }),
    localList: vi.fn(() => local),
  } as unknown as RoundWindow & {
    watch: ReturnType<typeof vi.fn>;
    view: ReturnType<typeof vi.fn>;
    retry: ReturnType<typeof vi.fn>;
    append: ReturnType<
      typeof vi.fn<(roundId: string, op: unknown) => RoundState>
    >;
    watchLocalList: ReturnType<typeof vi.fn>;
    localList: ReturnType<typeof vi.fn>;
  };
  return {
    roundWindow,
    // 端末内の一覧を設定し、購読者へ知らせる。
    setLocal(next: LocalRoundsList | null) {
      local = next;
      for (const listener of [...localListeners]) listener();
    },
    // 詳細の画面の状態を設定し、購読者へ知らせる。
    setView(roundId: string, next: DetailView<RoundScreen>) {
      views.set(roundId, next);
      for (const listener of [...(listeners.get(roundId) ?? [])]) listener();
    },
  };
}

// 詳細の画面のテストが使う、偽の手続きの入れ物。`RoundProceduresProvider`へ渡す。
export function createFakeRoundProcedures() {
  const issued = { ids: 0 };
  const { whenOnline, ...waiting } = createFakeWaiting();
  return {
    leaving: {
      completeRound: vi.fn().mockResolvedValue(undefined),
      deleteRoundAndLeave: vi.fn().mockResolvedValue(undefined),
    },
    deletion: {
      deleteRound: vi.fn().mockResolvedValue(undefined),
    },
    roundStart: {
      startRound: vi.fn().mockResolvedValue(undefined),
    },
    roundExport: {
      // 既定は永遠に未解決の1個のPromiseを返す(理由は`fetchPresets`と同じ)。
      exportRounds: vi.fn().mockReturnValue(new Promise<never>(() => {})),
    },
    members: {
      load: vi.fn().mockReturnValue(new Promise<never>(() => {})),
      addOwner: vi.fn().mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
        refresh: { status: "ok", data: null },
      }),
      cancelAddition: vi.fn().mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
        refresh: { status: "ok", data: null },
      }),
      setNumber: vi.fn().mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
        refresh: { status: "ok", data: null },
      }),
      leave: vi.fn().mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
        refresh: null,
      }),
      leaveInPlace: vi.fn().mockResolvedValue({
        write: { status: "ok", data: { applied: true } },
        refresh: null,
      }),
    },
    presetSaving: {
      savePreset: vi.fn().mockResolvedValue("saved"),
    },
    presetDeletion: {
      deletePreset: vi.fn().mockResolvedValue("deleted"),
    },
    fetching: {
      // 既定は永遠に未解決の1個のPromiseを返す。呼び手の無い既定の関数がファイルごとの関数カバレッジ閾値(95%)を割るため、関数ではなく戻り値で指定する。
      fetchPresets: vi.fn().mockReturnValue(new Promise<never>(() => {})),
      savedPresets: vi.fn().mockReturnValue(null),
      savedTargetFaces: vi.fn().mockReturnValue(null),
    },
    ids: {
      next: vi.fn(() => `id-${++issued.ids}`),
    },
    recordUserId: vi.fn(() => "user-1"),
    whenOnline,
    historyLoading: {
      loadList: vi.fn(),
      // 選択肢の既定は、どのチームにも所属しない利用者の取得の成功。
      loadPeople: vi.fn().mockResolvedValue({
        status: "ok",
        data: { selfId: "user-1", teams: [] },
      }),
      readDeleted: vi.fn().mockResolvedValue(new Set<string>()),
    },
    historyViewMemory: createFakeHistoryViewMemory().memory,
    historyPagesMemory: createHistoryPagesMemory(),
    replacePage: createBrowserPageNavigation().replace,
    ...waiting,
  } satisfies ComponentProps<typeof RoundProceduresProvider>["procedures"];
}

// 一覧のラウンド単位の1件。既定は屋外・リカーブで、距離が1つ(合計点と同じ小計)。
export function roundListItem(
  overrides: Partial<RoundListItem> = {},
): RoundListItem {
  const total = overrides.total ?? 0;
  return {
    id: "round-1",
    name: "午前練習",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
    total,
    distances: [{ distance: 70, isMarked: true, total }],
    owned: true,
    deletable: overrides.owned ?? true,
    ownerNames: [],
    ...overrides,
  };
}

// 一覧の距離単位の1件。既定は屋外・リカーブの1/1番目の距離。
export function distanceListItem(
  overrides: Partial<DistanceListItem> = {},
): DistanceListItem {
  return {
    id: "d-1",
    roundId: "round-1",
    name: "午前練習",
    roundDate: "2026-09-15",
    format: "outdoor",
    bowType: "recurve",
    distance: 50,
    isMarked: true,
    total: 300,
    ownerNames: [],
    ...overrides,
  };
}
