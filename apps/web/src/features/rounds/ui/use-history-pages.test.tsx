import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode, RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { createHistoryPagesMemory } from "../application/history-pages-memory";
import type { HistoryPeople } from "../domain/history-people";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import type { LoadedRoundsList } from "../domain/round-list";
import { isHistoryReturn } from "../domain/round-routes";
import { installFakeIntersectionObserver } from "./intersection-observer-test-helpers";
import {
  fakeSearchParams,
  followReplaceState,
} from "./navigation-test-helpers";
import { createFakeRoundProcedures } from "./round-stores-test-helpers";
import { RoundProceduresProvider } from "./rounds-context";
import { useHistoryPages } from "./use-history-pages";

// 公開の契約(記憶の書き込み)の引数から、表示の記憶の型を得る。
type HistoryPagesSnapshot = Parameters<
  ReturnType<typeof createHistoryPagesMemory>["write"]
>[0];

const RETURN_URL = "/rounds/history?return=1";
const scoreCondition: HistoryInput = {
  ...DEFAULT_HISTORY_INPUT,
  scoreDirection: "desc",
};

// 距離の構成と利用者を持つ条件。呼ぶたびに、内側の配列と行を作り直す。
const distancesCondition = (...distances: number[]): HistoryInput => ({
  ...DEFAULT_HISTORY_INPUT,
  distances: distances.map((distance) => ({ distance, targetFaceId: null })),
  teamId: "team-1",
  ownerIds: ["user-1", "user-2"],
});

function page(
  ids: string[],
  {
    hasMore = false,
    ...overrides
  }: Partial<LoadedRoundsList> & {
    hasMore?: boolean;
  } = {},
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
    after: hasMore ? (ids.at(-1) ?? null) : null,
    deleted: new Set(),
    ...overrides,
  };
}

const ok = (data: LoadedRoundsList): FetchResult<LoadedRoundsList> => ({
  status: "ok",
  data,
});

type Props = {
  input: HistoryInput;
  removed?: ReadonlySet<string>;
};

// 画面の要素(スクロールの入れ物 > 末尾の要素)。
function mountElements() {
  const container = document.createElement("div");
  const tail = document.createElement("div");
  container.append(tail);
  document.body.append(container);
  return { container, tail };
}

type Load =
  | FetchResult<LoadedRoundsList>
  | Promise<FetchResult<LoadedRoundsList>>;

type PeopleLoad =
  | FetchResult<HistoryPeople>
  | Promise<FetchResult<HistoryPeople>>;

type Rig = {
  loads?: Load[];
  // 順に起きる選択肢の取得の結果。省略時は、どのチームにも所属しない利用者の取得の成功。指定したときは、使い切った後の取得は終わらない。
  people?: PeopleLoad[];
  // 描画の前に書いておく、戻ったときの表示の記憶。
  stored?: HistoryPagesSnapshot;
  // 描画の前に設定する、端末の記録の削除済みのID(読み終わりを制御するときはその約束)。
  deleted?: Set<string> | Promise<Set<string>>;
  offline?: boolean;
};

// `loads`は、描画の直後から順に起きる取得の結果。使い切った後の取得は終わらない。
function setup(
  initial: Props = { input: DEFAULT_HISTORY_INPUT },
  rig: Rig = {},
) {
  const procedures = createFakeRoundProcedures();
  const { loadList, loadPeople, readDeleted } = procedures.historyLoading;
  loadList.mockReturnValue(new Promise(() => {}));
  for (const load of rig.loads ?? []) {
    loadList.mockReturnValueOnce(Promise.resolve(load));
  }
  if (rig.people) {
    loadPeople.mockReset();
    loadPeople.mockReturnValue(new Promise(() => {}));
    for (const result of rig.people) {
      loadPeople.mockReturnValueOnce(Promise.resolve(result));
    }
  }
  readDeleted.mockReturnValue(Promise.resolve(rig.deleted ?? new Set()));
  if (rig.stored) procedures.historyPagesMemory.write(rig.stored);
  if (rig.offline) procedures.goOffline();
  const intersection = installFakeIntersectionObserver();
  const elements = mountElements();
  const scrollRef: RefObject<HTMLElement | null> = {
    current: elements.container,
  };
  // 画面と同じく、戻りの印はURLの検索部から読んで渡す。
  const hook = renderHook(
    ({ input, removed = new Set<string>() }: Props) =>
      useHistoryPages({
        input,
        marked: isHistoryReturn(fakeSearchParams.useSearchParams().toString()),
        removed,
        scrollRef,
      }),
    {
      initialProps: initial,
      wrapper: ({ children }: { children: ReactNode }) => (
        <RoundProceduresProvider procedures={procedures}>
          {children}
        </RoundProceduresProvider>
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
    loadPeople,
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
    it("起点なしで1回取得し、取得できたページを返す", async () => {
      // Given
      const first = page(["a", "b"]);

      // When
      const { result, loadList } = setup(
        { input: DEFAULT_HISTORY_INPUT },
        { loads: [ok(first)] },
      );

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: first }),
      );
      expect(loadList).toHaveBeenCalledExactlyOnceWith(
        DEFAULT_HISTORY_INPUT,
        null,
      );
    });

    it("条件を変えると、表示済みを捨てて取得中にし、新しい条件で先頭から取得し直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ input: scoreCondition }));

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenLastCalledWith(scoreCondition, null);
    });

    it("条件を変えた後の取得が終わると、新しい条件の結果を表示する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      rerender({ input: scoreCondition });
      const second = page(["b"]);

      // When
      await act(async () => next.resolve(ok(second)));

      // Then
      expect(result.current.view).toEqual({ status: "ok", data: second });
    });

    it("値が同じで、内側の配列と行まで作り直した条件を渡し直しても、取得し直さず表示を保つ", async () => {
      // Given
      const first = page(["a"]);
      const { result, rerender, loadList } = setup(
        { input: distancesCondition(50, 30) },
        { loads: [ok(first)] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ input: distancesCondition(50, 30) }));

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({ status: "ok", data: first });
    });

    it("距離の構成の行の順序だけが違う条件は、別の条件として表示済みを捨てて取得し直す", async () => {
      // Given
      const { result, rerender, loadList } = setup(
        { input: distancesCondition(50, 30) },
        { loads: [ok(page(["a"])), ok(page(["b"]))] },
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      const reversed = distancesCondition(30, 50);

      // When
      rerender({ input: reversed });

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenLastCalledWith(reversed, null);
    });

    it("遅れて返った前の条件の結果は捨て、新しい条件の表示に連結しない", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const fresh = Promise.withResolvers<FetchResult<LoadedRoundsList>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [stale.promise, fresh.promise],
      });
      await waitFor(() => expect(loadList).toHaveBeenCalledTimes(1));
      rerender({ input: scoreCondition });

      // When
      await act(async () => fresh.resolve(ok(page(["new"]))));
      await act(async () => stale.resolve(ok(page(["old"]))));

      // Then
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["new"]),
      });
    });

    it("再試行すると、表示を取得中にして先頭から取得し直す", async () => {
      // Given
      const { result, loadList } = setup(undefined, {
        loads: [{ status: "error" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      act(() => result.current.retry());

      // Then
      expect(result.current.view).toEqual({ status: "loading" });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, null);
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
        loads: [{ status: "error" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      await act(async () => procedures.returnOnline());

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
    });
  });

  describe("続きの取得", () => {
    it("末尾が近づくと、前のページが返した続きの位置で1ページだけ取得する", async () => {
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
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, "b");
    });

    it("再描画の前に末尾の通知が2回届いても、続きの取得は1回だけ始める", async () => {
      // Given
      const { result, loadList, intersection, attachTail } = setup(undefined, {
        loads: [ok(page(["a", "b"], { hasMore: true }))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      act(() => {
        intersection.intersect();
        intersection.intersect();
      });

      // Then
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(result.current.more).toEqual({ status: "loading" });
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
      ["エラー", { status: "error" }],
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
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, "a");
      expect(result.current.more).toEqual({ status: "idle" });
      expect(itemIds()).toEqual(["a", "b"]);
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
      rerender({ input: scoreCondition });
      await waitFor(() => expect(itemIds()).toEqual(["fresh"]));

      // When
      await act(async () => stale.resolve(ok(page(["stale"]))));

      // Then
      expect(itemIds()).toEqual(["fresh"]);
    });
  });

  describe("離れるときの記憶", () => {
    it("先頭のページが成功していれば、連結したページ、削除済みと画面で除いたIDの和、続きの位置、選択肢、スクロールの位置を書く", async () => {
      // Given
      const { result, unmount, procedures, elements } = setup(
        { input: DEFAULT_HISTORY_INPUT, removed: new Set(["removed"]) },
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
        people: { selfId: "user-1", teams: [] },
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

    it("先頭のページがエラーのまま離れると、記憶を消す", async () => {
      // Given
      const { result, unmount, procedures } = setup(undefined, {
        stored: snapshot(page(["stale"])),
        loads: [{ status: "error" }],
      });
      await settledFirst(result);

      // When
      unmount();

      // Then
      expect(procedures.historyPagesMemory.read()).toBeNull();
    });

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

    it("削除済みのIDを読んでいる間に条件が変わると、記憶の表示を捨て、新しい条件の結果を表示する", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const deleted = Promise.withResolvers<Set<string>>();
      const { rerender, readDeleted, itemIds } = setup(undefined, {
        stored: snapshot(page(["remembered"])),
        deleted: deleted.promise,
        loads: [ok(page(["fresh"]))],
      });
      await waitFor(() => expect(readDeleted).toHaveBeenCalledTimes(1));
      rerender({ input: scoreCondition });
      await waitFor(() => expect(itemIds()).toEqual(["fresh"]));

      // When
      await act(async () => deleted.resolve(new Set()));

      // Then
      expect(itemIds()).toEqual(["fresh"]);
    });

    it("削除済みのIDを読んでいる間に条件が変わると、記憶したスクロールの位置も捨てる", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const deleted = Promise.withResolvers<Set<string>>();
      const { result, rerender, readDeleted, itemIds, elements } = setup(
        undefined,
        {
          stored: snapshot(page(["remembered"]), 300),
          deleted: deleted.promise,
          loads: [ok(page(["fresh"]))],
        },
      );
      await waitFor(() => expect(readDeleted).toHaveBeenCalledTimes(1));
      rerender({ input: scoreCondition });
      await waitFor(() => expect(itemIds()).toEqual(["fresh"]));
      await act(async () => deleted.resolve(new Set()));
      elements.container.scrollTop = 50;

      // When
      act(() => result.current.restoreScroll());

      // Then
      expect(elements.container.scrollTop).toBe(50);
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
        DEFAULT_HISTORY_INPUT,
        null,
      );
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

    it("印の無いURLで開くと、ハッシュを保って自分のURLに印を付ける", async () => {
      // Given
      window.location.hash = "#settings/account";

      // When
      const { result } = setup(undefined, { loads: [ok(page(["a"]))] });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      // 現在のhistory.stateを渡すと、Next.jsは置き換えを取り込まない。
      expect(window.history.replaceState).toHaveBeenCalledExactlyOnceWith(
        null,
        "",
        `${RETURN_URL}#settings/account`,
      );
    });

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
      await act(async () => rerender({ input: DEFAULT_HISTORY_INPUT }));
      act(() => fakeSearchParams.set("?return=1"));

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(window.history.replaceState).toHaveBeenCalledTimes(1);
    });
  });
});

// 「ユーザー」の選択肢。自分と、同じチームのうえだを選べる。
const peopleWithTeam: HistoryPeople = {
  selfId: "user-1",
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

describe("useHistoryPages: 「チーム」「ユーザー」の選択肢", () => {
  it("先頭のページと選択肢を並行して取得し、一覧は選択肢の取得を待たずに出す", async () => {
    // Given
    const people = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const first = page(["a"]);

    // When
    const { result, loadList, loadPeople } = setup(undefined, {
      loads: [ok(first)],
      people: [people.promise],
    });

    // Then
    await waitFor(() =>
      expect(result.current.view).toEqual({ status: "ok", data: first }),
    );
    expect(loadList).toHaveBeenCalledTimes(1);
    expect(loadPeople).toHaveBeenCalledTimes(1);
    expect(result.current.people).toBeNull();
    await act(async () => people.resolve(okPeople()));
    expect(result.current.people).toEqual(peopleWithTeam);
  });

  it("選択肢の取得が失敗しても、一覧は出し、選択肢はnullにする", async () => {
    // Given
    const first = page(["a"]);

    // When
    const { result } = setup(undefined, {
      loads: [ok(first)],
      people: [{ status: "error" }],
    });

    // Then
    await waitFor(() =>
      expect(result.current.view).toEqual({ status: "ok", data: first }),
    );
    expect(result.current.people).toBeNull();
  });

  it("条件を変えると選択肢も取得し直し、続きの取得では取得し直さない", async () => {
    // Given
    const { result, rerender, loadPeople, intersection, attachTail } = setup(
      undefined,
      {
        loads: [ok(page(["a"])), ok(page(["b"], { hasMore: true }))],
        people: [okPeople(), okPeople()],
      },
    );
    await waitFor(() => expect(result.current.view.status).toBe("ok"));
    rerender({ input: scoreCondition });
    await waitFor(() => expect(result.current.view.status).toBe("ok"));
    attachTail();

    // When
    await act(async () => intersection.intersect());

    // Then
    expect(loadPeople).toHaveBeenCalledTimes(2);
  });

  it("再試行すると、選択肢も取得し直す", async () => {
    // Given
    const { result, loadPeople } = setup(undefined, {
      loads: [{ status: "error" }, ok(page(["a"]))],
      people: [{ status: "error" }, okPeople()],
    });
    await waitFor(() => expect(result.current.view.status).toBe("error"));

    // When
    act(() => result.current.retry());

    // Then
    await waitFor(() => expect(result.current.people).toEqual(peopleWithTeam));
    expect(loadPeople).toHaveBeenCalledTimes(2);
  });

  it("条件を変えた後に遅れて届いた、前の条件の選択肢の結果は使わない", async () => {
    // Given
    const stale = Promise.withResolvers<FetchResult<HistoryPeople>>();
    const { result, rerender } = setup(undefined, {
      people: [stale.promise, okPeople()],
    });
    rerender({ input: scoreCondition });
    await waitFor(() => expect(result.current.people).toEqual(peopleWithTeam));

    // When
    await act(async () =>
      stale.resolve(okPeople({ selfId: "user-1", teams: [] })),
    );

    // Then
    expect(result.current.people).toEqual(peopleWithTeam);
  });

  it("戻りの記憶があれば、選択肢もページも取得せず、記憶の選択肢を使う", async () => {
    // Given
    fakeSearchParams.set("?return=1");

    // When
    const { result, loadList, loadPeople } = setup(undefined, {
      stored: { list: page(["a"]), people: peopleWithTeam, scrollTop: 0 },
    });
    await waitFor(() => expect(result.current.view.status).toBe("ok"));

    // Then
    expect(loadPeople).not.toHaveBeenCalled();
    expect(loadList).not.toHaveBeenCalled();
    expect(result.current.people).toEqual(peopleWithTeam);
  });
});

function snapshot(list: LoadedRoundsList, scrollTop = 0): HistoryPagesSnapshot {
  return {
    list,
    people: { selfId: "user-1", teams: [] },
    scrollTop,
  };
}
