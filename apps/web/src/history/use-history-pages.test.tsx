import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode, RefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import { roundListItem } from "@/rounds/parts/card-items-test-helpers";
import type { HistorySnapshot } from "./history";
import { HistoryProvider } from "./history-context";
import { installFakeIntersectionObserver } from "./history-screen-test-helpers";
import { fakeLoadPage, setupHistory } from "./history-test-helpers";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";
import { type HistoryPage, isHistoryReturn } from "./list";
import { fakeSearchParams } from "./search-params-test-helpers";
import { useHistoryPages } from "./use-history-pages";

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
  { hasMore = false }: { hasMore?: boolean } = {},
): HistoryPage {
  return {
    items: ids.map((id) => roundListItem({ id, name: id })),
    after: hasMore ? (ids.at(-1) ?? null) : null,
    acceptedAt: 0,
  };
}

// 重ならないIDを、`from`番目から`count`件作る。
const idsOf = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => `i${from + index}`);

const ok = (data: HistoryPage): FetchResult<HistoryPage> => ({
  status: "ok",
  data,
});

type Props = { input: HistoryInput };

// 画面の要素(スクロールの入れ物 > 末尾の要素)。
function mountElements() {
  const container = document.createElement("div");
  const tail = document.createElement("div");
  container.append(tail);
  document.body.append(container);
  return { container, tail };
}

type Load = FetchResult<HistoryPage> | Promise<FetchResult<HistoryPage>>;

type Rig = {
  loads?: Load[];
  // 描画の前に書いておく、戻ったときの表示の記憶。
  stored?: HistorySnapshot;
  offline?: boolean;
  // 描画の前に起こしておく受け付けの数。
  accepted?: number;
};

// `loads`は、描画の直後から順に起きる取得の結果。使い切った後の取得は終わらない。
// 戻りの印を付けるURLの書き直しは、URLの検索部を替える。
function setup(
  initial: Props = { input: DEFAULT_HISTORY_INPUT },
  rig: Rig = {},
) {
  const harness = setupHistory({ offline: rig.offline });
  const { history, navigation, connectivity, accept } = harness;
  navigation.rewrite.mockImplementation((path: string) => {
    fakeSearchParams.set(new URL(path, "http://localhost").search);
  });
  // 結果の`acceptedAt`は、呼んだ時点の受け付けの数になる。
  const loadList = fakeLoadPage(history, () => history.accepted.count());
  loadList.mockReturnValue(new Promise(() => {}));
  for (const load of rig.loads ?? []) {
    loadList.mockReturnValueOnce(Promise.resolve(load));
  }
  if (rig.stored) history.remember(rig.stored);
  for (let i = 0; i < (rig.accepted ?? 0); i += 1) accept();
  const intersection = installFakeIntersectionObserver();
  const elements = mountElements();
  const scrollRef: RefObject<HTMLElement | null> = {
    current: elements.container,
  };
  // 画面と同じく、戻りの印はURLの検索部から読んで渡す。
  const mount = () =>
    renderHook(
      ({ input }: Props) =>
        useHistoryPages({
          input,
          marked: isHistoryReturn(
            fakeSearchParams.useSearchParams().toString(),
          ),
          scrollRef,
        }),
      {
        initialProps: initial,
        wrapper: ({ children }: { children: ReactNode }) => (
          <HistoryProvider history={history}>{children}</HistoryProvider>
        ),
      },
    );
  const hook = mount();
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
    history,
    loadList,
    rewrite: navigation.rewrite,
    connectivity,
    intersection,
    elements,
    attachTail,
    itemIds,
    // サーバーの受け付けを1つ起こす。
    accept: () => act(async () => accept()),
    // 離れた後に、同じ手続きで画面を開き直す。
    mount,
  };
}

const settledFirst = (result: { current: { view: { status: string } } }) =>
  waitFor(() => expect(result.current.view.status).not.toBe("loading"));

afterEach(() => {
  fakeSearchParams.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("useHistoryPages", () => {
  describe("先頭のページの取得", () => {
    it("条件を変えると、表示済みを捨てて取得中にし、新しい条件で先頭から取得した結果を表示する", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, rerender, loadList } = setup(undefined, {
        loads: [ok(page(["a"])), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // When
      await act(async () => rerender({ input: scoreCondition }));
      const during = result.current.view;
      await act(async () => next.resolve(ok(page(["b"]))));

      // Then
      expect(during).toEqual({ status: "loading" });
      expect(loadList).toHaveBeenLastCalledWith(scoreCondition, null);
      expect(result.current.view).toEqual({ status: "ok", data: page(["b"]) });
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
      const stale = Promise.withResolvers<FetchResult<HistoryPage>>();
      const fresh = Promise.withResolvers<FetchResult<HistoryPage>>();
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

    it("再試行すると、失敗の表示を残したまま先頭から取得し直し、結果に差し替える", async () => {
      // Given
      const { result, loadList } = setup(undefined, {
        loads: [{ status: "error" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      act(() => result.current.retry());

      // Then
      expect(result.current.view).toEqual({ status: "error", retrying: true });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, null);
    });
  });

  describe("先頭のページがオフライン", () => {
    it("通信が戻ると、取り直して表示する", async () => {
      // Given
      const { result, loadList, connectivity } = setup(undefined, {
        offline: true,
        loads: [{ status: "offline" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("offline"));

      // When
      await act(async () => connectivity.goOnline());

      // Then
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      expect(loadList).toHaveBeenCalledTimes(2);
    });

    it("取り直しも再びオフラインになった後、次の復帰でもう1回取り直して表示する", async () => {
      // Given
      const reply = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, connectivity } = setup(undefined, {
        offline: true,
        loads: [{ status: "offline" }, reply.promise, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      await act(async () => connectivity.goOnline());
      await act(async () => {
        connectivity.goOffline();
        reply.resolve({ status: "offline" });
      });

      // When
      await act(async () => connectivity.goOnline());

      // Then
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(result.current.view).toEqual({ status: "ok", data: page(["a"]) });
    });

    it("エラーのときは、通信が戻っても取り直さない", async () => {
      // Given
      const { result, loadList, connectivity } = setup(undefined, {
        offline: true,
        loads: [{ status: "error" }, ok(page(["a"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("error"));

      // When
      await act(async () => connectivity.goOnline());

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
    });
  });

  describe("続きの取得", () => {
    it("続きのページに取得済みと同じIDの項目があれば、先に出た方を残して2回出さない", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, intersection, attachTail, itemIds } = setup(undefined, {
        loads: [ok(page(["a", "b"], { hasMore: true })), next.promise],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      act(() => intersection.intersect());

      // When
      await act(async () => next.resolve(ok(page(["b", "c"]))));

      // Then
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

    it("続きの取得が失敗すると、表示済みを残して自動の取得を止める", async () => {
      // Given
      const first = page(["a"], { hasMore: true });
      const { result, loadList, intersection, attachTail } = setup(undefined, {
        loads: [ok(first), { status: "error" }],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();

      // When
      await act(async () => intersection.intersect());
      act(() => intersection.intersect());

      // Then
      expect(result.current.more).toMatchObject({ status: "error" });
      expect(result.current.view).toEqual({ status: "ok", data: first });
      expect(loadList).toHaveBeenCalledTimes(2);
    });

    it("続きの取得が失敗した後は、通信が戻っても取り直さず、再試行の間は失敗を残して同じ起点を取り直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<HistoryPage>>();
      const {
        result,
        loadList,
        intersection,
        attachTail,
        connectivity,
        itemIds,
      } = setup(undefined, {
        offline: true,
        loads: [
          ok(page(["a"], { hasMore: true })),
          { status: "offline" },
          next.promise,
        ],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      await act(async () => intersection.intersect());
      await act(async () => connectivity.goOnline());
      const callsAfterReturnOnline = loadList.mock.calls.length;

      // When
      act(() => result.current.retryMore());
      const during = result.current.more;
      await act(async () => next.resolve(ok(page(["b"]))));

      // Then
      expect(during).toEqual({ status: "offline", retrying: true });
      expect(callsAfterReturnOnline).toBe(2);
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, "a");
      expect(result.current.more).toEqual({ status: "idle" });
      expect(itemIds()).toEqual(["a", "b"]);
    });

    it("続きの取得中に条件が変わったら、その結果は捨てる", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<HistoryPage>>();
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

  describe("受け付けの後の読み直し", () => {
    it.each([
      { loaded: 2, limit: 50 },
      { loaded: 60, limit: 60 },
    ])(
      "記憶より受け付けが進んで戻ると、記憶を出したまま先頭から$limit件を1回取得し、届いた結果に丸ごと差し替える(読み込み済み$loaded件)",
      async ({ loaded, limit }) => {
        // Given
        fakeSearchParams.set("?return=1");
        const remembered = page(idsOf(loaded), { hasMore: true });
        const fresh = page(["new", "i0"], { hasMore: true });
        const reply = Promise.withResolvers<FetchResult<HistoryPage>>();

        // When
        const { result, loadList } = setup(undefined, {
          stored: snapshot(remembered),
          accepted: 1,
          loads: [reply.promise],
        });
        const during = result.current.view;
        await act(async () => reply.resolve(ok(fresh)));

        // Then
        expect(during).toEqual({ status: "ok", data: remembered });
        expect(loadList).toHaveBeenCalledExactlyOnceWith(
          DEFAULT_HISTORY_INPUT,
          null,
          limit,
        );
        expect(result.current.view).toEqual({
          status: "ok",
          data: { ...fresh, acceptedAt: 1 },
        });
      },
    );

    it("表示中の受け付けで、前の一覧を出したまま1回取得し、差し替える", async () => {
      // Given
      const first = page(["a"]);
      const reply = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, accept } = setup(undefined, {
        loads: [ok(first), reply.promise],
      });
      await settledFirst(result);

      // When
      await accept();
      const during = result.current.view;
      await act(async () => reply.resolve(ok(page(["b"]))));

      // Then
      expect(during).toEqual({ status: "ok", data: first });
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_INPUT,
        null,
        50,
      );
      expect(result.current.view).toEqual({
        status: "ok",
        data: { ...page(["b"]), acceptedAt: 1 },
      });
    });

    it("先頭のページの取得中に受け付けがあれば、表示した後に1回読み直す", async () => {
      // Given
      const first = Promise.withResolvers<FetchResult<HistoryPage>>();
      const reply = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, accept } = setup(undefined, {
        loads: [first.promise, reply.promise],
      });
      await accept();

      // When
      await act(async () => first.resolve(ok(page(["a"]))));
      const shown = result.current.view;
      await act(async () => reply.resolve(ok(page(["b"]))));

      // Then
      expect(shown).toEqual({ status: "ok", data: page(["a"]) });
      expect(loadList).toHaveBeenCalledTimes(2);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_INPUT,
        null,
        50,
      );
      expect(result.current.view).toEqual({
        status: "ok",
        data: { ...page(["b"]), acceptedAt: 1 },
      });
    });

    it("読み直しの間の複数の受け付けは、終わった後の1回にまとめる", async () => {
      // Given
      const reply = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, accept, itemIds } = setup(undefined, {
        loads: [ok(page(["a"])), reply.promise, ok(page(["c"]))],
      });
      await settledFirst(result);
      await accept();
      await accept();
      await accept();
      const callsWhileRefreshing = loadList.mock.calls.length;

      // When
      await act(async () => reply.resolve(ok(page(["b"]))));

      // Then
      expect(callsWhileRefreshing).toBe(2);
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(itemIds()).toEqual(["c"]);
    });

    it.each(["error", "offline"] as const)(
      "読み直しが%sで失敗すると、前の一覧のままで何も示さず、通信が戻っても取得せず、次の受け付けで読み直す",
      async (status) => {
        // Given
        const first = page(["a"]);
        const { result, loadList, accept, connectivity, itemIds } = setup(
          undefined,
          {
            offline: true,
            loads: [ok(first), { status }, ok(page(["b"]))],
          },
        );
        await settledFirst(result);
        await accept();
        const failed = {
          view: result.current.view,
          more: result.current.more,
        };

        // When
        await act(async () => connectivity.goOnline());
        const callsAfterReturnOnline = loadList.mock.calls.length;
        await accept();

        // Then
        expect(failed).toEqual({
          view: { status: "ok", data: first },
          more: { status: "idle" },
        });
        expect(callsAfterReturnOnline).toBe(2);
        expect(loadList).toHaveBeenCalledTimes(3);
        expect(itemIds()).toEqual(["b"]);
      },
    );

    it("読み直しが失敗した後に離れて戻ると、受け付けが増えていなくても読み直す", async () => {
      // Given
      const first = page(["a"]);
      const { result, loadList, accept, unmount, mount } = setup(undefined, {
        loads: [ok(first), { status: "error" }, ok(page(["b"]))],
      });
      await settledFirst(result);
      await accept();
      unmount();

      // When
      const returned = mount();
      await act(async () => {});

      // Then
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_INPUT,
        null,
        50,
      );
      expect(returned.result.current.view).toEqual({
        status: "ok",
        data: { ...page(["b"]), acceptedAt: 1 },
      });
    });

    it("続きの取得中の受け付けは、続きが届くまで読み直さず、届いた後に、つないだ件数で読み直す", async () => {
      // Given
      const next = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, accept, intersection, attachTail } = setup(
        undefined,
        {
          loads: [
            ok(page(idsOf(50), { hasMore: true })),
            next.promise,
            ok(page(["b"])),
          ],
        },
      );
      await settledFirst(result);
      attachTail();
      act(() => intersection.intersect());
      await accept();
      const callsWhileLoadingMore = loadList.mock.calls.length;

      // When
      await act(async () => next.resolve(ok(page(idsOf(10, 50)))));

      // Then
      expect(callsWhileLoadingMore).toBe(2);
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(loadList).toHaveBeenLastCalledWith(
        DEFAULT_HISTORY_INPUT,
        null,
        60,
      );
    });

    it("読み直しの間に末尾が近づくと、すぐ続きを取得し、続きの後につないだ件数で読み直し、先の読み直しの結果は使わない", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<HistoryPage>>();
      const next = Promise.withResolvers<FetchResult<HistoryPage>>();
      const fresh = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, loadList, accept, intersection, attachTail, itemIds } =
        setup(undefined, {
          loads: [
            ok(page(idsOf(50), { hasMore: true })),
            stale.promise,
            next.promise,
            fresh.promise,
          ],
        });
      await settledFirst(result);
      attachTail();
      await accept();

      // When
      await act(async () => intersection.intersect());
      const callsOnMore = loadList.mock.calls.length;
      await act(async () =>
        next.resolve(ok(page(idsOf(10, 50), { hasMore: true }))),
      );
      await act(async () => fresh.resolve(ok(page(["fresh"]))));
      await act(async () => stale.resolve(ok(page(["stale"]))));

      // Then
      expect(callsOnMore).toBe(3);
      expect(loadList.mock.calls.slice(1)).toEqual([
        [DEFAULT_HISTORY_INPUT, null, 50],
        [DEFAULT_HISTORY_INPUT, "i49"],
        [DEFAULT_HISTORY_INPUT, null, 60],
      ]);
      expect(itemIds()).toEqual(["fresh"]);
    });

    it("読み直しが失敗した後は、続きを取得しても読み直さない", async () => {
      // Given
      const { result, loadList, accept, intersection, attachTail, itemIds } =
        setup(undefined, {
          loads: [
            ok(page(["a"], { hasMore: true })),
            { status: "error" },
            ok(page(["b"])),
          ],
        });
      await settledFirst(result);
      await accept();
      attachTail();

      // When
      await act(async () => intersection.intersect());

      // Then
      expect(loadList).toHaveBeenCalledTimes(3);
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, "a");
      expect(itemIds()).toEqual(["a", "b"]);
    });

    it("読み直しの間に条件が変わったら、読み直しの結果は捨てる", async () => {
      // Given
      const stale = Promise.withResolvers<FetchResult<HistoryPage>>();
      const { result, rerender, loadList, accept, itemIds } = setup(undefined, {
        loads: [ok(page(["a"])), stale.promise, ok(page(["fresh"]))],
      });
      await settledFirst(result);
      await accept();
      await act(async () => rerender({ input: scoreCondition }));

      // When
      await act(async () => stale.resolve(ok(page(["stale"]))));

      // Then
      expect(itemIds()).toEqual(["fresh"]);
      expect(loadList).toHaveBeenCalledTimes(3);
    });

    it("続きの失敗を表示している間の受け付けは読み直し、失敗の表示を残し、再試行は新しい続きの位置から取る", async () => {
      // Given
      const { result, loadList, accept, intersection, attachTail, itemIds } =
        setup(undefined, {
          loads: [
            ok(page(["a"], { hasMore: true })),
            { status: "error" },
            ok(page(["x", "y"], { hasMore: true })),
            ok(page(["z"])),
          ],
        });
      await settledFirst(result);
      attachTail();
      await act(async () => intersection.intersect());
      await accept();
      await act(async () => intersection.intersect());
      const refreshed = { ids: itemIds(), more: result.current.more };
      const callsBeforeRetry = loadList.mock.calls.length;

      // When
      await act(async () => result.current.retryMore());

      // Then
      expect(refreshed).toEqual({
        ids: ["x", "y"],
        more: { status: "error", retrying: false },
      });
      expect(callsBeforeRetry).toBe(3);
      expect(loadList).toHaveBeenLastCalledWith(DEFAULT_HISTORY_INPUT, "y");
      expect(itemIds()).toEqual(["x", "y", "z"]);
    });
  });

  describe("離れるときの記憶", () => {
    it("先頭のページが成功していれば、続きをつないだページ、続きの位置、スクロールの位置を書く", async () => {
      // Given
      const { result, unmount, history, elements, intersection, attachTail } =
        setup(undefined, {
          loads: [
            ok(page(["a", "b"], { hasMore: true })),
            ok(page(["c"], { hasMore: true })),
          ],
        });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      attachTail();
      await act(async () => intersection.intersect());
      elements.container.scrollTop = 240;

      // When
      unmount();

      // Then
      expect(history.recall()).toEqual({
        page: page(["a", "b", "c"], { hasMore: true }),
        scrollTop: 240,
      });
    });

    it("先頭のページがエラーのまま離れると、記憶を消す", async () => {
      // Given
      const { result, unmount, history } = setup(undefined, {
        stored: snapshot(page(["stale"])),
        loads: [{ status: "error" }],
      });
      await settledFirst(result);

      // When
      unmount();

      // Then
      expect(history.recall()).toBeNull();
    });
  });

  describe("戻りの印", () => {
    it.each(["?return=0", "?other=1"])(
      "URLの検索部が「%s」で印ではないなら、記憶があっても使わず先頭から取得する",
      async (search) => {
        // Given
        fakeSearchParams.set(search);

        // When
        const { result, loadList } = setup(undefined, {
          stored: snapshot(page(["stale"])),
          loads: [ok(page(["fresh"]))],
        });
        await waitFor(() => expect(result.current.view.status).toBe("ok"));

        // Then
        expect(loadList).toHaveBeenCalledTimes(1);
        expect(result.current.view).toEqual({
          status: "ok",
          data: page(["fresh"]),
        });
      },
    );

    it("印のあるURLで開き、記憶があれば、取得せずに最初の描画から記憶を表示する", () => {
      // Given
      fakeSearchParams.set("?return=1");
      const remembered = page(["a", "b"]);

      // When
      const { result, loadList, rewrite } = setup(undefined, {
        stored: snapshot(remembered),
      });

      // Then
      expect(result.current.view).toEqual({ status: "ok", data: remembered });
      expect(loadList).not.toHaveBeenCalled();
      expect(rewrite).not.toHaveBeenCalled();
    });

    it("戻った後に条件が変わると、記憶の表示とスクロールの位置を捨て、新しい条件の結果を表示する", async () => {
      // Given
      fakeSearchParams.set("?return=1");
      const { result, rerender, itemIds, elements } = setup(undefined, {
        stored: snapshot(page(["remembered"]), 300),
        loads: [ok(page(["fresh"]))],
      });
      elements.container.scrollTop = 50;

      // When
      rerender({ input: scoreCondition });
      await waitFor(() => expect(itemIds()).toEqual(["fresh"]));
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
      const { result, loadList, rewrite } = setup(undefined, {
        stored: snapshot(page(["stale"])),
        loads: [ok(page(["fresh"]))],
      });
      await waitFor(() => expect(result.current.view.status).toBe("ok"));

      // Then
      expect(loadList).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({
        status: "ok",
        data: page(["fresh"]),
      });
      expect(rewrite).toHaveBeenCalledExactlyOnceWith(RETURN_URL);
    });

    it("表示中に印の無い値へ替わると、表示済みを捨てて先頭から取得し直し、印を付け直す", async () => {
      // Given
      const { result, loadList, rewrite } = setup(undefined, {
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
      expect(rewrite).toHaveBeenCalledTimes(2);
    });
  });
});

function snapshot(list: HistoryPage, scrollTop = 0): HistorySnapshot {
  return { page: list, scrollTop };
}
