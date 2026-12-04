import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, type RefObject, useMemo, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { createHistoryPagesMemory } from "../application/history-pages-memory";
import type { FetchResult } from "../domain/fetch-status";
import type { HistoryPeople } from "../domain/history-people";
import {
  DEFAULT_HISTORY_CONDITION,
  DEFAULT_HISTORY_VIEW_STATE,
  type HistoryCondition,
  type HistoryInput,
  historyConditionOf,
} from "../domain/history-view-state";
import type { LoadedRoundsList } from "../domain/round-list";
import { cardLayout } from "./card-layout";
import { installFakeIntersectionObserver } from "./intersection-observer-test-helpers";
import {
  fakeSearchParams,
  followReplaceState,
} from "./navigation-test-helpers";
import {
  createFakeRoundProcedures,
  createFakeRoundsListStore,
} from "./round-stores-test-helpers";
import {
  RoundProceduresProvider,
  RoundsListStoreProvider,
} from "./rounds-context";
import { useHistoryPages } from "./use-history-pages";

// 公開の契約(記憶の書き込み)の引数から、表示の記憶の型を得る。
type HistoryPagesSnapshot = Parameters<
  ReturnType<typeof createHistoryPagesMemory>["write"]
>[0];

// 行の固定の高さ(境界線を含む)。件数は、この値と画面の高さから決まる。
const ROW_HEIGHT = cardLayout.pitchPx;

vi.mock("next/navigation", async () => {
  const { fakeSearchParams: fake } = await import("./navigation-test-helpers");
  return { useSearchParams: fake.useSearchParams };
});

const RETURN_URL = "/rounds/history?return=1";
const scoreCondition: HistoryCondition = {
  ...DEFAULT_HISTORY_CONDITION,
  scoreDirection: "desc",
};

function distanceRow(distance: number) {
  return {
    distance,
    arrowsPerEnd: null,
    targetFaceId: null,
  };
}

function page(
  ids: string[],
  overrides: Partial<LoadedRoundsList> = {},
): LoadedRoundsList {
  return {
    items: ids.map((id) => ({
      id,
      name: id,
      roundDate: "2026-09-15",
      format: "outdoor",
      bowType: "recurve",
      total: 0,
      distances: [],
      owned: true,
      deletable: true,
      ownerNames: [],
    })),
    hasMore: false,
    after: ids.at(-1) ?? null,
    deleted: new Set(),
    ...overrides,
  };
}

// 距離単位の1ページ。距離のID(`d-…`)と属するラウンドのIDを区別できるようにする。
function distancePage(
  ids: string[],
  overrides: Partial<LoadedRoundsList> = {},
): LoadedRoundsList {
  return {
    items: ids.map((id) => ({
      id,
      roundId: `round-of-${id}`,
      name: id,
      roundDate: "2026-09-15",
      format: "outdoor",
      bowType: "recurve",
      distance: 50,
      isMarked: true,
      total: 0,
      ownerNames: [],
    })),
    hasMore: false,
    after: ids.at(-1) ?? null,
    deleted: new Set(),
    ...overrides,
  };
}

const distanceUnitCondition: HistoryCondition = {
  ...DEFAULT_HISTORY_CONDITION,
  unit: "distance",
};

const ok = (data: LoadedRoundsList): FetchResult<LoadedRoundsList> => ({
  status: "ok",
  data,
});

type Props = {
  condition: HistoryCondition | null;
  removed?: ReadonlySet<string>;
};

// 利用者を選んでいない条件のため、入力値は利用者の選択だけを条件に合わせる(選べない利用者は外れず、入力値は確定されない)。
const inputOf = (condition: HistoryCondition | null): HistoryInput | null =>
  condition && {
    ...DEFAULT_HISTORY_VIEW_STATE.input,
    ownerIds: condition.ownerIds,
  };

// 画面の要素の入れ物(スクロールの入れ物 > 履歴の要素)と、末尾の要素。
function mountElements() {
  const container = document.createElement("div");
  container.style.overflowY = "auto";
  const anchor = document.createElement("div");
  const tail = document.createElement("div");
  anchor.append(tail);
  container.append(anchor);
  document.body.append(container);
  return { container, anchor, tail };
}

// Errorは、取得の関数が拒否することを表す。
type Load =
  | FetchResult<LoadedRoundsList>
  | Promise<FetchResult<LoadedRoundsList>>
  | Error;

type Rig = {
  loads?: Load[];
  // 描画の前に書いておく、戻ったときの表示の記憶。
  stored?: HistoryPagesSnapshot;
  // 描画の前に設定する、端末の記録の削除済みのID。Errorは、読み直しが拒否されることを表す。
  deleted?: Set<string> | Error;
  // 画面の高さ(`window.innerHeight`)。省略時は行の高さの8倍。
  viewportHeight?: number;
  offline?: boolean;
};

// `loads`は、描画の直後から順に起きる取得の結果。使い切った後の取得は終わらない。
function setup(
  initial: Props = { condition: DEFAULT_HISTORY_CONDITION },
  rig: Rig = {},
) {
  const listStore = createFakeRoundsListStore();
  const procedures = createFakeRoundProcedures();
  const { loadList, readDeleted } = listStore.store;
  loadList.mockReturnValue(new Promise(() => {}));
  for (const load of rig.loads ?? []) {
    if (load instanceof Error) loadList.mockRejectedValueOnce(load);
    else loadList.mockReturnValueOnce(Promise.resolve(load));
  }
  if (rig.deleted instanceof Error) readDeleted.mockRejectedValue(rig.deleted);
  else readDeleted.mockResolvedValue(rig.deleted ?? new Set());
  if (rig.stored) procedures.historyPagesMemory.write(rig.stored);
  if (rig.offline) procedures.goOffline();
  const intersection = installFakeIntersectionObserver();
  const elements = mountElements();
  const anchorRef: RefObject<HTMLElement | null> = {
    current: elements.anchor,
  };
  vi.stubGlobal("innerHeight", rig.viewportHeight ?? ROW_HEIGHT * 8);
  const hook = renderHook(
    ({ condition, removed = new Set<string>() }: Props) =>
      useHistoryPages({
        input: inputOf(condition),
        condition,
        applyInput: () => {},
        removed,
        anchorRef,
      }),
    {
      initialProps: initial,
      wrapper: ({ children }: { children: ReactNode }) => (
        <RoundsListStoreProvider store={listStore.store}>
          <RoundProceduresProvider procedures={procedures}>
            {children}
          </RoundProceduresProvider>
        </RoundsListStoreProvider>
      ),
    },
  );
  const attachTail = () =>
    act(() => {
      hook.result.current.tailRef(elements.tail);
    });
  const itemIds = () => {
    const { view } = hook.result.current;
    return view.status === "ok" && view.data.items.map((item) => item.id);
  };
  return {
    ...hook,
    loadList,
    readDeleted,
    procedures,
    intersection,
    elements,
    attachTail,
    itemIds,
  };
}

const settledFirst = (result: { current: { view: { status: string } } }) =>
  waitFor(() => expect(result.current.view.status).not.toBe("loading"));

beforeEach(() => {
  followReplaceState();
});

afterEach(() => {
  fakeSearchParams.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  window.location.hash = "";
});

describe("useHistoryPages", () => {
  describe("先頭のページの取得", () => {
    it("条件を読んだ後に、起点なしで1回取得し、取得できたページを返す", async () => {
      // Given
      const first = page(["a", "b"]);
      const { result, rerender, loadList } = setup(
        { condition: null },
        { loads: [ok(first)] },
      );
      const callsBeforeCondition = loadList.mock.calls.length;
      const viewBeforeCondition = result.current.view;

      // When
      rerender({ condition: DEFAULT_HISTORY_CONDITION });

      // Then
      expect(callsBeforeCondition).toBe(0);
      expect(viewBeforeCondition).toEqual({ status: "loading" });
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: first }),
      );
      // 画面の高さ(行の高さの8倍)を行の高さで割った2画面分。
      expect(loadList).toHaveBeenCalledExactlyOnceWith(
        DEFAULT_HISTORY_CONDITION,
        null,
        16,
      );
    });

    it.each([
      ["測れない(0)", 0, 10],
      ["行の4件分しかない", ROW_HEIGHT * 4, 10],
      ["行の20件分", ROW_HEIGHT * 20, 40],
      ["行の何百件分もある", ROW_HEIGHT * 500, 50],
    ])(
      "画面の高さが%sときも、件数は行の固定の高さから10から50の範囲で渡す",
      async (_name, viewportHeight, expected) => {
        // Given
        const { loadList } = setup(undefined, { viewportHeight });
        // ページの取得は、選択肢の取得の解決の後に始まる。
        await act(async () => {});

        // When
        const size = loadList.mock.calls[0]?.[2];

        // Then
        expect(size).toBe(expected);
      },
    );

    it("条件を変えると、表示済みを捨てて取得中にし、新しい条件で先頭から取得し直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ condition: scoreCondition }));

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenLastCalledWith(scoreCondition, null, 16);
    });

    it("条件を変えた後の取得が終わると、新しい条件の結果を表示する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      rerender({ condition: scoreCondition });
      const second = page(["b"]);

      // When
      await act(async () => next.resolve(ok(second)));

      // Then
      expect(result.current.view).toEqual({ status: "ok", data: second });
    });

    it("日付の向きだけを変えた条件でも、表示済みを捨てて、その条件で先頭から取得し直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const ascCondition: HistoryCondition = {
        ...DEFAULT_HISTORY_CONDITION,
        dateDirection: "asc",
      };

      // When
      await act(async () => rerender({ condition: ascCondition }));

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenLastCalledWith(ascCondition, null, 16);
    });

    it("期間と得点の範囲だけを変えた条件でも、表示済みを捨てて、その条件で先頭から取得し直す", async () => {
      // Given
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), ok(page(["b"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const rangeCondition: HistoryCondition = {
        ...DEFAULT_HISTORY_CONDITION,
        dateFrom: "2026-05-01",
        scoreMax: 0,
      };

      // When
      rerender({ condition: rangeCondition });

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenLastCalledWith(rangeCondition, null, 16);
    });

    it("単位だけを変えた条件でも、表示済みを捨てて取得中にし、新しい条件で先頭から取得し直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ condition: distanceUnitCondition }));

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenLastCalledWith(
        distanceUnitCondition,
        null,
        16,
      );
    });

    it("単位を変えた後の取得が終わると、新しい単位の結果を表示する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      rerender({ condition: distanceUnitCondition });
      const second = distancePage(["d-1"]);

      // When
      await act(async () => next.resolve(ok(second)));

      // Then
      expect(result.current.view).toEqual({ status: "ok", data: second });
    });

    it("距離の行だけを変えた条件(単位が距離)でも、表示済みを捨てて、その条件で先頭から取得し直す", async () => {
      // Given
      const { result, rerender, loadList } = setup(
        { condition: distanceUnitCondition },
        { loads: [ok(distancePage(["d-1"])), ok(distancePage(["d-2"]))] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const rowCondition: HistoryCondition = {
        ...distanceUnitCondition,
        distanceRow: distanceRow(50),
      };

      // When
      rerender({ condition: rowCondition });

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenLastCalledWith(rowCondition, null, 16);
    });

    it("距離の行の中身が同じでオブジェクトだけを作り直した条件を渡し直しても、取得し直さず表示を保つ", async () => {
      // Given
      const first = distancePage(["d-1"]);
      const { result, rerender, loadList } = setup(
        {
          condition: {
            ...distanceUnitCondition,
            distanceRow: distanceRow(50),
          },
        },
        { loads: [ok(first)] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () =>
        rerender({
          condition: { ...distanceUnitCondition, distanceRow: distanceRow(50) },
        }),
      );

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({ status: "ok", data: first });
    });

    it("値が同じで参照だけが違う条件を渡し直しても、取得し直さず表示を保つ", async () => {
      // Given
      const first = page(["a"]);
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(first)],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () =>
        rerender({ condition: { ...DEFAULT_HISTORY_CONDITION } }),
      );

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({ status: "ok", data: first });
    });

    it("距離の構成だけを変えた条件でも、表示済みを捨てて、その条件で先頭から取得し直す", async () => {
      // Given
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), ok(page(["b"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const distanceCondition: HistoryCondition = {
        ...DEFAULT_HISTORY_CONDITION,
        distances: [distanceRow(50)],
      };

      // When
      rerender({ condition: distanceCondition });

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenLastCalledWith(distanceCondition, null, 16);
    });

    it("距離の構成の中身が同じで配列だけを作り直した条件を渡し直しても、取得し直さず表示を保つ", async () => {
      // Given
      const first = page(["a"]);
      const { result, rerender, loadList } = setup(
        {
          condition: {
            ...DEFAULT_HISTORY_CONDITION,
            distances: [distanceRow(50)],
          },
        },
        { loads: [ok(first)] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () =>
        rerender({
          condition: {
            ...DEFAULT_HISTORY_CONDITION,
            distances: [distanceRow(50)],
          },
        }),
      );

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({ status: "ok", data: first });
    });

    it("距離の構成の行の順序だけが違う条件は、別の条件として取得し直す", async () => {
      // Given
      const { result, rerender, loadList } = setup(
        {
          condition: {
            ...DEFAULT_HISTORY_CONDITION,
            distances: [distanceRow(50), distanceRow(30)],
          },
        },
        { loads: [ok(page(["a"])), ok(page(["b"]))] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const reversed: HistoryCondition = {
        ...DEFAULT_HISTORY_CONDITION,
        distances: [distanceRow(30), distanceRow(50)],
      };

      // When
      rerender({ condition: reversed });

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenLastCalledWith(reversed, null, 16);
    });

    it("遅れて返った、範囲を変える前の条件の結果は捨て、新しい条件の表示に連結しない", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const fresh = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [stale.promise, fresh.promise],
      });
      await waitFor(() => expect(loadList).toHaveBeenCalledTimes(1));
      rerender({
        condition: { ...DEFAULT_HISTORY_CONDITION, scoreMin: 500 },
      });

      // When
      await act(async () => fresh.resolve(ok(page(["new"]))));
      await act(async () => stale.resolve(ok(page(["old"]))));

      // Then
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["new"]),
      });
    });

    it("遅れて返った前の条件の結果は捨て、新しい条件の表示に連結しない", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const fresh = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [stale.promise, fresh.promise],
      });
      await waitFor(() => expect(loadList).toHaveBeenCalledTimes(1));
      rerender({ condition: scoreCondition });

      // When
      await act(async () => fresh.resolve(ok(page(["new"]))));
      await act(async () => stale.resolve(ok(page(["old"]))));

      // Then
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["new"]),
      });
    });

    it("取得が拒否されても、取得中のまま固定せずエラーにする", async () => {
      // Given

      // When
      const { result } = setup(undefined, { loads: [new Error("boom")] });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // Then
      expect(result.current.view).toEqual({
        status: "error",
        reason: "failed",
      });
    });

    it("再試行すると、表示を取得中にして先頭から取得し直す", async () => {
      // Given
      const { result, loadList } = setup(undefined, {
        loads: [{ status: "error", reason: "failed" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      act(() => result.current.retry());

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_CONDITION,
        null,
        16,
      );
    });
  });

  describe("先頭のページがオフライン", () => {
    it("通信が戻ると、取り直して表示する", async () => {
      // Given
      const { result, loadList, procedures } = setup(undefined, {
        offline: true,
        loads: [{ status: "offline" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("offline"));

      // When
      await act(async () => procedures.returnOnline());

      // Then
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenCalledTimes(2);
    });

    it("エラーのときは、通信が戻っても取り直さない", async () => {
      // Given
      const { result, loadList, procedures } = setup(undefined, {
        offline: true,
        loads: [{ status: "error", reason: "failed" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      await act(async () => procedures.returnOnline());

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
    });
  });

  describe("続きの取得", () => {
    it("末尾が近づくと、前のページの最後のラウンドを起点に1ページだけ取得して連結する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, loadList, intersection, attachTail } = setup(undefined, {
        loads: [ok(page(["a", "b"], { hasMore: true })), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      act(() => intersection.intersect());
      act(() => intersection.intersect());

      // Then
      expect(result.current.more).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_CONDITION,
        "b",
        16,
      );
    });

    it("続きの取得が終わると、取得済みの下に連結し、続きの取得を終える", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, intersection, attachTail, itemIds } = setup(undefined, {
        loads: [ok(page(["a", "b"], { hasMore: true })), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      act(() => intersection.intersect());

      // When
      await act(async () => next.resolve(ok(page(["c"]))));

      // Then
      expect(result.current.more).toEqual({ status: "idle" });
      expect(itemIds()).toEqual(["a", "b", "c"]);
    });

    it("距離単位の続きの取得は、前のページの最後の項目の距離のID(属するラウンドのIDでない)を起点にする", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, loadList, intersection, attachTail } = setup(
        { condition: distanceUnitCondition },
        {
          loads: [
            ok(distancePage(["d-1", "d-2"], { hasMore: true })),
            next.promise,
          ],
        },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      act(() => intersection.intersect());
      act(() => intersection.intersect());

      // Then
      expect(loadList).toHaveBeenLastCalledWith(
        distanceUnitCondition,
        "d-2",
        16,
      );
    });

    it("距離単位の続きの取得が終わると、取得済みの下に連結する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, intersection, attachTail, itemIds } = setup(
        { condition: distanceUnitCondition },
        {
          loads: [
            ok(distancePage(["d-1", "d-2"], { hasMore: true })),
            next.promise,
          ],
        },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      act(() => intersection.intersect());

      // When
      await act(async () => next.resolve(ok(distancePage(["d-3"]))));

      // Then
      expect(itemIds()).toEqual(["d-1", "d-2", "d-3"]);
    });

    it("成功した後も末尾が近ければ、続けて取得し、続きがなくなると止まる", async () => {
      // Given
      const { result, loadList, intersection, attachTail } = setup(undefined, {
        loads: [
          ok(page(["a"], { hasMore: true })),
          ok(page(["b"], { hasMore: true })),
          ok(page(["c"])),
        ],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      intersection.setNear(true);

      // When
      attachTail();

      // Then
      await waitFor(() => expect(loadList).toHaveBeenCalledTimes(3));
      expect(loadList.mock.calls.map(([, after]) => after)).toEqual([
        null,
        "a",
        "b",
      ]);
      await waitFor(() =>
        expect(result.current.more).toEqual({ status: "idle" }),
      );
      expect(loadList).toHaveBeenCalledTimes(3);
    });

    it("続きがないときは、末尾が近づいても取得しない", async () => {
      // Given
      const { result, loadList, intersection, attachTail } = setup(undefined, {
        loads: [ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      act(() => intersection.intersect());

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
    });

    it("スクロールの入れ物を基準に末尾を監視する", async () => {
      // Given
      const { result, intersection, attachTail, elements } = setup(undefined, {
        loads: [ok(page(["a"], { hasMore: true }))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      attachTail();

      // Then
      const [observer] = intersection.observers();
      expect(observer?.init?.root).toBe(elements.container);
      expect([...(observer?.targets ?? [])]).toEqual([elements.tail]);
    });

    it.each([
      ["オフライン", { status: "offline" }],
      ["エラー", { status: "error", reason: "failed" }],
    ] as const)(
      "続きの取得が%sで失敗すると、表示済みを残して自動の取得を止める",
      async (_name, failure) => {
        // Given
        const first = page(["a"], { hasMore: true });
        const { result, loadList, intersection, attachTail } = setup(
          undefined,
          { loads: [ok(first), failure] },
        );
        await waitFor(() => expect(result.current.view.status).toBe("ok"));
        attachTail();

        // When
        await act(async () => intersection.intersect());
        act(() => intersection.intersect());

        // Then
        expect(result.current.more).toEqual(failure);
        expect(result.current.view).toEqual({ status: "ok", data: first });
        expect(loadList).toHaveBeenCalledTimes(2);
      },
    );

    it("続きの取得が失敗した後は、通信が戻っても取り直さず、再試行で同じ起点を取り直す", async () => {
      // Given
      const {
        result,
        loadList,
        intersection,
        attachTail,
        procedures,
        itemIds,
      } = setup(undefined, {
        offline: true,
        loads: [
          ok(page(["a"], { hasMore: true })),
          { status: "offline" },
          ok(page(["b"])),
        ],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      await act(async () => intersection.intersect());
      await act(async () => procedures.returnOnline());
      const callsAfterReturnOnline = loadList.mock.calls.length;

      // When
      await act(async () => result.current.retryMore());

      // Then
      expect(callsAfterReturnOnline).toBe(2);
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_CONDITION,
        "a",
        16,
      );
      expect(result.current.more).toEqual({ status: "idle" });
      expect(itemIds()).toEqual(["a", "b"]);
    });

    it("続きの取得が拒否されても、取得中のまま固定せずエラーにする", async () => {
      // Given
      const { result, intersection, attachTail } = setup(undefined, {
        loads: [ok(page(["a"], { hasMore: true })), new Error("boom")],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      await act(async () => intersection.intersect());

      // Then
      expect(result.current.more).toEqual({
        status: "error",
        reason: "failed",
      });
    });

    it("続きの取得中に条件が変わったら、その結果は捨てる", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, intersection, attachTail, itemIds } = setup(
        undefined,
        {
          loads: [
            ok(page(["a"], { hasMore: true })),
            stale.promise,
            ok(page(["fresh"])),
          ],
        },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      act(() => intersection.intersect());
      rerender({ condition: scoreCondition });
      await waitFor(() => expect(itemIds()).toEqual(["fresh"]));

      // When
      await act(async () => stale.resolve(ok(page(["stale"]))));

      // Then
      expect(itemIds()).toEqual(["fresh"]);
    });
  });

  describe("離れるときの記憶", () => {
    it("先頭のページが成功していれば、連結したページ、削除済みと画面で除いたIDの和、続きの有無と起点、スクロールの位置を書く", async () => {
      // Given
      const { result, unmount, procedures, elements } = setup(
        { condition: DEFAULT_HISTORY_CONDITION, removed: new Set(["removed"]) },
        {
          loads: [
            ok(page(["a", "b"], { hasMore: true, deleted: new Set(["gone"]) })),
          ],
        },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      elements.container.scrollTop = 240;

      // When
      unmount();

      // Then
      expect(procedures.historyPagesMemory.read()).toEqual({
        list: page(["a", "b"], {
          hasMore: true,
          deleted: new Set(["gone", "removed"]),
        }),
        people: { selfId: "user-1", selfName: "わたなべ", teams: [] },
        scrollTop: 240,
      });
    });

    it("続きの取得中に離れても、取得済みのページだけを書く", async () => {
      // Given
      const first = page(["a"], { hasMore: true });
      const { result, unmount, intersection, attachTail, procedures } = setup(
        undefined,
        { loads: [ok(first)] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      act(() => intersection.intersect());

      // When
      unmount();

      // Then
      expect(procedures.historyPagesMemory.read()?.list).toEqual(first);
    });

    it("続きの取得が失敗した状態で離れても、取得済みのページだけを書く", async () => {
      // Given
      const first = page(["a"], { hasMore: true });
      const { result, unmount, intersection, attachTail, procedures } = setup(
        undefined,
        { loads: [ok(first), { status: "offline" }] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      await act(async () => intersection.intersect());

      // When
      unmount();

      // Then
      expect(procedures.historyPagesMemory.read()?.list).toEqual(first);
    });

    it.each([
      ["エラー", { status: "error", reason: "failed" }],
      ["オフライン", { status: "offline" }],
    ] as const)(
      "先頭のページが%sのまま離れると、記憶を消す",
      async (_name, failure) => {
        // Given
        const { result, unmount, procedures } = setup(undefined, {
          offline: true,
          stored: snapshot(page(["stale"])),
          loads: [failure],
        });
        await settledFirst(result);

        // When
        unmount();

        // Then
        expect(procedures.historyPagesMemory.read()).toBeNull();
      },
    );

    it("先頭のページが取得中のまま離れると、記憶を消す", () => {
      // Given
      const { unmount, procedures } = setup(undefined, {
        stored: snapshot(page(["stale"])),
      });

      // When
      unmount();

      // Then
      expect(procedures.historyPagesMemory.read()).toBeNull();
    });

    it("離れた後に返った取得の結果は、記憶に書かない", async () => {
      // Given
      const late = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { unmount, procedures } = setup(undefined, {
        loads: [late.promise],
      });
      unmount();

      // When
      await act(async () => late.resolve(ok(page(["a"]))));

      // Then
      expect(procedures.historyPagesMemory.read()).toBeNull();
    });
  });

  describe("戻りの印", () => {
    it("印のあるURLで開き、記憶があれば、取得せずに記憶を表示し、削除済みのIDを読み直して足す", async () => {
      // Given
      fakeSearchParams.set("?return=1");

      // When
      const { result, loadList, readDeleted } = setup(undefined, {
        stored: snapshot(page(["a", "b"], { deleted: new Set(["d1"]) })),
        deleted: new Set(["d2"]),
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(loadList).not.toHaveBeenCalled();
      expect(readDeleted).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["a", "b"], { deleted: new Set(["d1", "d2"]) }),
      });
      expect(window.history.replaceState).not.toHaveBeenCalled();
    });

    it("距離単位の表示済みも記憶し、印のあるURLで開くと、取得せずに復元する", async () => {
      // Given
      const shown = distancePage(["d-1", "d-2"], { hasMore: true });
      const first = setup(
        { condition: distanceUnitCondition },
        { loads: [ok(shown)] },
      );
      await waitFor(() => expect(first.result.current.view.status).toBe("ok"));
      first.unmount();
      const stored = first.procedures.historyPagesMemory.read();
      fakeSearchParams.set("?return=1");

      // When
      const { result, loadList } = setup(
        { condition: distanceUnitCondition },
        { stored: stored ?? undefined },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(loadList).not.toHaveBeenCalled();
      expect(result.current.view).toEqual({ status: "ok", data: shown });
    });

    it("記憶したスクロールの位置は、一覧が描かれたときに戻す", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const { result, elements } = setup(undefined, {
        stored: snapshot(page(["a"]), 300),
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      act(() => result.current.restoreScroll());

      // Then
      expect(elements.container.scrollTop).toBe(300);
    });

    it("戻す位置がなければ、スクロールの位置を変えない", async () => {
      // Given
      const { result, elements } = setup(undefined, {
        loads: [ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      elements.container.scrollTop = 50;

      // When
      act(() => result.current.restoreScroll());

      // Then
      expect(elements.container.scrollTop).toBe(50);
    });

    it("印のあるURLで開いても記憶が無ければ、先頭から取得する", async () => {
      // Given
      fakeSearchParams.set("?return=1");

      // When
      const { result, loadList } = setup(undefined, {
        loads: [ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(loadList).toHaveBeenCalledExactlyOnceWith(
        DEFAULT_HISTORY_CONDITION,
        null,
        16,
      );
    });

    it("記憶の削除済みの読み直しが失敗したら、記憶を使わず先頭から取得する", async () => {
      // Given
      fakeSearchParams.set("?return=1");

      // When
      const { result, loadList } = setup(undefined, {
        stored: snapshot(page(["stale"])),
        deleted: new Error("boom"),
        loads: [ok(page(["fresh"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["fresh"]),
      });
    });

    it("印の無いURLで開くと、記憶があっても使わず先頭から取得し、自分のURLに印を付ける", async () => {
      // Given

      // When
      const { result, loadList, readDeleted } = setup(undefined, {
        stored: snapshot(page(["stale"])),
        loads: [ok(page(["fresh"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(readDeleted).not.toHaveBeenCalled();
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["fresh"]),
      });
      // 現在のhistory.stateを渡すと、Next.jsは置き換えを取り込まない。
      expect(window.history.replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        RETURN_URL,
      );
    });

    it.each([
      [
        "ハッシュがあれば、ハッシュを保って",
        "#settings/account",
        `${RETURN_URL}#settings/account`,
      ],
      ["ハッシュが無ければ、ハッシュを付けずに", "", RETURN_URL],
    ])(
      "印の無いURLで開くと、%s自分のURLに印を付ける",
      async (_name, hash, expected) => {
        // Given
        window.location.hash = hash;

        // When
        const { result } = setup(undefined, { loads: [ok(page(["a"]))] });
        await waitFor(() => expect(result.current.view.status).toBe("ok"));

        // Then
        // 現在のhistory.stateを渡すと、Next.jsは置き換えを取り込まない。
        expect(window.history.replaceState).toHaveBeenCalledExactlyOnceWith(
          null,
          "",
          expected,
        );
      },
    );

    it("表示中に印の無い値へ替わると、表示済みを捨てて先頭から取得し直し、印を付け直す", async () => {
      // Given
      const { result, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), ok(page(["b"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const callsBeforeReplace = loadList.mock.calls.length;

      // When
      // 履歴の項目を押すと、Next.jsは印の無いURLへ検索部を替える。
      act(() => fakeSearchParams.set(""));

      // Then
      expect(callsBeforeReplace).toBe(1);
      await waitFor(() =>
        expect(result.current.view).toEqual({
          status: "ok",
          data: page(["b"]),
        }),
      );
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(window.history.replaceState).toHaveBeenCalledTimes(2);
    });

    it("印の付いた値のままなら、再描画しても取得し直さない", async () => {
      // Given
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ condition: DEFAULT_HISTORY_CONDITION }));
      act(() => fakeSearchParams.set("?return=1"));

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(window.history.replaceState).toHaveBeenCalledTimes(1);
    });
  });
});

// 「ユーザー名」の選択肢。自分と、同じチームのうえだを選べる。
const peopleWithTeam: HistoryPeople = {
  selfId: "user-1",
  selfName: "わたなべ",
  teams: [
    {
      id: "team-1",
      name: "朝練",
      members: [
        { id: "user-1", name: "わたなべ" },
        { id: "user-ueda", name: "うえだ" },
      ],
    },
  ],
};

const okPeople = (
  data: HistoryPeople = peopleWithTeam,
): FetchResult<HistoryPeople> => ({ status: "ok", data });

// 入力値を画面と同じように持ち、確定した値から条件を導く使い方で、フックを描画する。
// `people`は、順に起きる選択肢の取得の結果。使い切った後の取得は終わらない。
function setupPeople(
  rig: {
    teamId?: string | null;
    ownerIds?: string[];
    people?: (
      | FetchResult<HistoryPeople>
      | Promise<FetchResult<HistoryPeople>>
    )[];
    loads?: FetchResult<LoadedRoundsList>[];
    stored?: HistoryPagesSnapshot;
    offline?: boolean;
  } = {},
) {
  const listStore = createFakeRoundsListStore();
  const procedures = createFakeRoundProcedures();
  const { loadList, loadPeople } = listStore.store;
  loadList.mockReturnValue(new Promise(() => {}));
  for (const load of rig.loads ?? []) loadList.mockResolvedValueOnce(load);
  loadPeople.mockReset();
  loadPeople.mockReturnValue(new Promise(() => {}));
  for (const result of rig.people ?? []) {
    loadPeople.mockReturnValueOnce(Promise.resolve(result));
  }
  if (rig.stored) procedures.historyPagesMemory.write(rig.stored);
  if (rig.offline) procedures.goOffline();
  const intersection = installFakeIntersectionObserver();
  const elements = mountElements();
  const anchorRef: RefObject<HTMLElement | null> = {
    current: elements.anchor,
  };
  const applyInput = vi.fn<(input: HistoryInput) => void>();
  const removed = new Set<string>();
  const hook = renderHook(
    () => {
      const [input, setInput] = useState<HistoryInput>({
        ...DEFAULT_HISTORY_VIEW_STATE.input,
        teamId: rig.teamId ?? null,
        ownerIds: rig.ownerIds ?? [],
      });
      const condition = useMemo(() => historyConditionOf(input), [input]);
      const pages = useHistoryPages({
        input,
        condition,
        applyInput: (next) => {
          applyInput(next);
          setInput(next);
        },
        removed,
        anchorRef,
      });
      return { ...pages, input, setInput };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <RoundsListStoreProvider store={listStore.store}>
          <RoundProceduresProvider procedures={procedures}>
            {children}
          </RoundProceduresProvider>
        </RoundsListStoreProvider>
      ),
    },
  );
  // 検索で入力値を確定する。
  const search = (change: Partial<HistoryInput>) =>
    act(async () =>
      hook.result.current.setInput((input) => ({ ...input, ...change })),
    );
  const attachTail = () =>
    act(() => {
      hook.result.current.tailRef(elements.tail);
    });
  // ページの取得に渡した、選んだ利用者の並び。
  const requestedOwners = () =>
    loadList.mock.calls.map(([condition]) => condition.ownerIds);
  return {
    ...hook,
    loadList,
    loadPeople,
    applyInput,
    procedures,
    intersection,
    attachTail,
    search,
    requestedOwners,
  };
}

type PeopleRig = ReturnType<typeof setupPeople>;

describe("useHistoryPages: 「ユーザー名」の選択肢", () => {
  const first = ok(page(["a"]));
  const failedPeople: FetchResult<HistoryPeople> = {
    status: "error",
    reason: "failed",
  };

  // 先頭のページを取得する場面。`arrange`はその直前までを整え、返した操作で取得が始まる。
  const occasions: [
    string,
    () => Promise<{ rig: PeopleRig; act: () => Promise<unknown> }>,
  ][] = [
    [
      "戻りの印が無いURLで開く",
      async () => {
        const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
        const rig = setupPeople({ people: [deferred.promise] });
        return {
          rig,
          act: () => act(async () => deferred.resolve(okPeople())),
        };
      },
    ],
    [
      "戻りの印があり記憶が無いURLで開く",
      async () => {
        fakeSearchParams.set("?return=1");
        const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
        const rig = setupPeople({ people: [deferred.promise] });
        return {
          rig,
          act: () => act(async () => deferred.resolve(okPeople())),
        };
      },
    ],
    [
      "条件を変える",
      async () => {
        const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
        const rig = setupPeople({
          people: [okPeople(), deferred.promise],
          loads: [first],
        });
        await act(async () => {});
        await rig.search({ format: "outdoor" });
        return {
          rig,
          act: () => act(async () => deferred.resolve(okPeople())),
        };
      },
    ],
    [
      "再試行する",
      async () => {
        const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
        const rig = setupPeople({
          people: [okPeople(), deferred.promise],
          loads: [{ status: "error", reason: "failed" }],
        });
        await act(async () => {});
        await act(async () => rig.result.current.retry());
        return {
          rig,
          act: () => act(async () => deferred.resolve(okPeople())),
        };
      },
    ],
    [
      "オフラインから通信が戻る",
      async () => {
        const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
        const rig = setupPeople({
          offline: true,
          people: [{ status: "offline" }, deferred.promise],
        });
        await act(async () => {});
        await act(async () => rig.procedures.returnOnline());
        return {
          rig,
          act: () => act(async () => deferred.resolve(okPeople())),
        };
      },
    ],
  ];

  it.each(occasions)(
    "%sと、選択肢を取得し、その解決の後に先頭のページを取得する",
    async (_name, arrange) => {
      // Given
      const { rig, act: resolvePeople } = await arrange();
      const peopleRequested = rig.loadPeople.mock.calls.length;
      const pagesBefore = rig.loadList.mock.calls.length;

      // When
      await resolvePeople();

      // Then
      expect(peopleRequested).toBeGreaterThan(0);
      expect(rig.loadList).toHaveBeenCalledTimes(pagesBefore + 1);
      expect(rig.loadList.mock.lastCall?.[1]).toBeNull();
      expect(rig.result.current.people).toEqual(peopleWithTeam);
    },
  );

  it("続きの取得は、選択肢を取得し直さない", async () => {
    // Given
    const rig = setupPeople({
      people: [okPeople()],
      loads: [ok(page(["a"], { hasMore: true })), ok(page(["b"]))],
    });
    await act(async () => {});
    rig.attachTail();

    // When
    await act(async () => rig.intersection.intersect());

    // Then
    expect(rig.loadList).toHaveBeenCalledTimes(2);
    expect(rig.loadPeople).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["オフライン", { status: "offline" }],
    ["失敗", { status: "error", reason: "failed" }],
    [
      "サインインの必要による拒否",
      { status: "error", reason: "unauthenticated" },
    ],
  ] as [string, FetchResult<HistoryPeople>][])(
    "選択肢の取得が%sなら、先頭のページの失敗と同じ状態にし、ページを取得しない",
    async (_name, result) => {
      // Given
      // 通信が切れていないと、オフラインの結果はすぐ取り直す。
      const rig = setupPeople({ offline: true, people: [result] });

      // When
      await act(async () => {});

      // Then
      expect(rig.result.current.view).toEqual(result);
      expect(rig.result.current.people).toBeNull();
      expect(rig.loadList).not.toHaveBeenCalled();
    },
  );

  it("選択肢の取得が拒否(例外)されても、エラーにし、ページを取得しない", async () => {
    // Given
    const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const rig = setupPeople({ people: [deferred.promise] });

    // When
    await act(async () => deferred.reject(new Error("boom")));

    // Then
    expect(rig.result.current.view).toEqual(failedPeople);
    expect(rig.loadList).not.toHaveBeenCalled();
  });

  it("選べない利用者を含む条件は、外した後の選択だけでページを取得し、確定した入力値を書く", async () => {
    // Given
    const deferred = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const rig = setupPeople({
      teamId: "team-1",
      ownerIds: ["user-left", "user-ueda"],
      people: [deferred.promise],
    });

    // When
    await act(async () => deferred.resolve(okPeople()));

    // Then
    expect(rig.applyInput).toHaveBeenCalledExactlyOnceWith({
      ...DEFAULT_HISTORY_VIEW_STATE.input,
      teamId: "team-1",
      ownerIds: ["user-ueda"],
    });
    expect(rig.requestedOwners()).toEqual([["user-ueda"]]);
    expect(rig.loadPeople).toHaveBeenCalledTimes(1);
    expect(rig.result.current.people).toEqual(peopleWithTeam);
  });

  it("選んだ利用者が全員選べなければ、チームを指定なしに戻した条件でページを取得する", async () => {
    // Given
    const rig = setupPeople({
      teamId: "team-1",
      ownerIds: ["user-left"],
      people: [okPeople()],
    });

    // When
    await act(async () => {});

    // Then
    expect(rig.result.current.input).toMatchObject({
      teamId: null,
      ownerIds: [],
    });
    expect(rig.loadList).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: null, ownerIds: [] }),
      null,
      expect.any(Number),
    );
  });

  it("選択肢の取得中に条件を変えると、古い選択肢の結果で入力値もページも変わらない", async () => {
    // Given
    const stale = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const rig = setupPeople({
      ownerIds: ["user-ueda"],
      people: [stale.promise],
    });
    await rig.search({ format: "outdoor" });

    // When
    // 古い結果は、選んだ利用者が選べない選択肢である。
    await act(async () =>
      stale.resolve(
        okPeople({ selfId: "user-1", selfName: "わたなべ", teams: [] }),
      ),
    );

    // Then
    expect(rig.applyInput).not.toHaveBeenCalled();
    expect(rig.result.current.input.ownerIds).toEqual(["user-ueda"]);
    expect(rig.loadList).not.toHaveBeenCalled();
    expect(rig.result.current.people).toBeNull();
  });

  it("選択肢の取得中に離れると、遅れて届いた結果で入力値もページも変わらない", async () => {
    // Given
    const stale = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const rig = setupPeople({
      ownerIds: ["user-left"],
      people: [stale.promise],
    });
    rig.unmount();

    // When
    await act(async () => stale.resolve(okPeople()));

    // Then
    expect(rig.applyInput).not.toHaveBeenCalled();
    expect(rig.loadList).not.toHaveBeenCalled();
  });

  describe("戻りの表示", () => {
    // 記憶の選択肢は今は選べない利用者を含まないが、戻る操作では選択を変えない。
    const stored: HistoryPagesSnapshot = {
      list: page(["a"]),
      people: peopleWithTeam,
      scrollTop: 0,
    };

    it("記憶があれば、選択肢もページも取得せず、記憶の選択肢と選択のままにする", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const remembered = { ownerIds: ["user-left"], stored };

      // When
      const rig = setupPeople(remembered);
      await act(async () => {});

      // Then
      expect(rig.loadPeople).not.toHaveBeenCalled();
      expect(rig.loadList).not.toHaveBeenCalled();
      expect(rig.result.current.people).toEqual(peopleWithTeam);
      expect(rig.result.current.input.ownerIds).toEqual(["user-left"]);
      expect(rig.applyInput).not.toHaveBeenCalled();
    });

    it("その後に条件を変えると、選択肢を取得し直してからページを取得する", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const rig = setupPeople({ stored, people: [okPeople()] });
      await act(async () => {});

      // When
      await rig.search({ format: "outdoor" });

      // Then
      expect(rig.loadPeople).toHaveBeenCalledTimes(1);
      expect(rig.loadList).toHaveBeenCalledTimes(1);
    });
  });
});

function snapshot(list: LoadedRoundsList, scrollTop = 0): HistoryPagesSnapshot {
  return {
    list,
    people: { selfId: "user-1", selfName: "わたなべ", teams: [] },
    scrollTop,
  };
}
