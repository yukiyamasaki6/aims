import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { type FetchResult, type WhenOnline, whenOnlineOf } from "@/action";
import { createFakeConnectivity } from "@/signals/signals-test-helpers";
import { useFetchResult } from ".";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// 通信の復帰の合図(whenOnline)は、偽の通信の状態で実物を動かし、購読と取り消しの数を数える。
// offlineの結果が返る状況は、通信が切れているので、offlineの結果を扱うテストはgoOfflineで始める。
function setup() {
  const connectivity = createFakeConnectivity();
  let cancelled = 0;
  const watch = vi.fn<WhenOnline>((listener) => {
    const stop = whenOnlineOf(connectivity)(listener);
    return () => {
      cancelled += 1;
      stop();
    };
  });
  return {
    fake: {
      whenOnline: watch,
      goOffline: () => connectivity.goOffline(),
      returnOnline: () => connectivity.goOnline(),
      online: { cancelled: () => cancelled },
    },
  };
}

describe("useFetchResult", () => {
  describe("正常系", () => {
    it("取得中はloading、完了すると結果を返す", async () => {
      // Given
      const { fake } = setup();
      const d = deferred<FetchResult<number>>();

      // When
      const { result } = renderHook(() =>
        useFetchResult(() => d.promise, fake.whenOnline),
      );
      const pending = result.current.view;
      await act(async () => d.resolve({ status: "ok", data: 1 }));

      // Then
      expect(pending).toEqual({ status: "loading" });
      expect(result.current.view).toEqual({ status: "ok", data: 1 });
    });

    it("失敗の表示中にreloadすると、失敗を残したままretryingにし、結果が届くと差し替える", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce({ status: "ok", data: 2 });
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));

      // When
      act(() => result.current.reload());

      // Then
      expect(result.current.view).toEqual({ status: "offline" });
      expect(result.current.retrying).toBe(true);
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: 2 }),
      );
      expect(result.current.retrying).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("offlineのとき、通信が戻ると、失敗を残したままretryingにして再取得し、結果が届くと差し替える", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce({ status: "ok", data: 2 });
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));

      // When
      act(() => fake.returnOnline());

      // Then
      expect(result.current.view).toEqual({ status: "offline" });
      expect(result.current.retrying).toBe(true);
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: 2 }),
      );
      expect(result.current.retrying).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
  });

  describe("最初の結果を渡したとき", () => {
    it("取得せず、最初からその結果を返す", async () => {
      // Given
      const { fake } = setup();
      const fetcher = vi.fn(
        async (): Promise<FetchResult<number>> => ({ status: "ok", data: 2 }),
      );
      const first: FetchResult<number> = { status: "ok", data: 1 };
      const views: unknown[] = [];

      // When
      renderHook(() => {
        const fetched = useFetchResult(fetcher, fake.whenOnline, first);
        views.push(fetched.view);
      });
      await act(async () => {});

      // Then
      expect(fetcher).not.toHaveBeenCalled();
      expect(views[0]).toEqual({ status: "ok", data: 1 });
      expect(views.at(-1)).toEqual({ status: "ok", data: 1 });
    });

    it("それがofflineなら、通信の復帰で1回取り直す", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi.fn(
        async (): Promise<FetchResult<number>> => ({ status: "ok", data: 2 }),
      );
      const first: FetchResult<number> = { status: "offline" };
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline, first),
      );

      // When
      await act(async () => fake.returnOnline());

      // Then
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(result.current.view).toEqual({ status: "ok", data: 2 });
    });
  });

  describe("reload", () => {
    it("表示を保ったまま取り直し、okが返ると差し替える", async () => {
      // Given
      const { fake } = setup();
      const d = deferred<FetchResult<number>>();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "ok", data: 1 })
        .mockReturnValueOnce(d.promise);
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: 1 }),
      );

      // When
      act(() => result.current.reload());
      const during = result.current.view;
      await act(async () => d.resolve({ status: "ok", data: 2 }));

      // Then
      expect(during).toEqual({ status: "ok", data: 1 });
      expect(result.current.view).toEqual({ status: "ok", data: 2 });
    });

    it.each([
      ["error", { status: "error" }],
      ["offline", { status: "offline" }],
    ] satisfies [string, FetchResult<number>][])(
      "okの表示中に取り直しが%sなら、今の表示を保つ",
      async (_name, failure) => {
        // Given
        const { fake } = setup();
        const fetcher = vi
          .fn<() => Promise<FetchResult<number>>>()
          .mockResolvedValueOnce({ status: "ok", data: 1 })
          .mockResolvedValueOnce(failure);
        const { result } = renderHook(() =>
          useFetchResult(fetcher, fake.whenOnline),
        );
        await waitFor(() => expect(result.current.view.status).toBe("ok"));

        // When
        await act(async () => result.current.reload());

        // Then
        expect(fetcher).toHaveBeenCalledTimes(2);
        expect(result.current.view).toEqual({ status: "ok", data: 1 });
      },
    );
  });

  describe("境界", () => {
    it("取り直しが重なり、先に始めた結果が後から届いても、最後に始めた結果のままにする", async () => {
      // Given
      const { fake } = setup();
      const earlier = deferred<FetchResult<number>>();
      const later = deferred<FetchResult<number>>();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "ok", data: 1 })
        .mockReturnValueOnce(earlier.promise)
        .mockReturnValueOnce(later.promise);
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("ok"));
      act(() => result.current.reload());
      act(() => result.current.reload());

      // When
      await act(async () => later.resolve({ status: "ok", data: 3 }));
      await act(async () => earlier.resolve({ status: "ok", data: 2 }));

      // Then
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(result.current.view).toEqual({ status: "ok", data: 3 });
    });

    it("通信の復帰が続けて起きても、再取得は1回だけ", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const d = deferred<FetchResult<number>>();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "offline" })
        .mockReturnValueOnce(d.promise);
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));

      // When
      act(() => {
        fake.returnOnline();
        fake.goOffline();
        fake.returnOnline();
      });
      const calls = fetcher.mock.calls.length;
      // 保留した取得を終え、テストの後に状態の更新を残さない。
      await act(async () => d.resolve({ status: "ok", data: 1 }));

      // Then
      expect(calls).toBe(2);
    });

    it("復帰後の再取得が再びofflineなら繰り返さず、次の復帰で再取得する", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "offline" })
        .mockImplementationOnce(async () => {
          fake.goOffline();
          return { status: "offline" };
        })
        .mockResolvedValueOnce({ status: "ok", data: 3 });
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      act(() => fake.returnOnline());
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      const callsBeforeNextReturn = fetcher.mock.calls.length;

      // When
      act(() => fake.returnOnline());

      // Then
      await waitFor(() =>
        expect(result.current.view).toEqual({ status: "ok", data: 3 }),
      );
      expect(callsBeforeNextReturn).toBe(2);
      expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it("再試行の間の復帰では、古い購読を取り消してあり、重複して取得しない", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const d = deferred<FetchResult<number>>();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValueOnce({ status: "offline" })
        .mockReturnValueOnce(d.promise);
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      act(() => result.current.reload());

      // When
      act(() => fake.returnOnline());
      const calls = fetcher.mock.calls.length;
      // 保留した取得を終え、テストの後に状態の更新を残さない。
      await act(async () => d.resolve({ status: "ok", data: 1 }));

      // Then
      expect(calls).toBe(2);
      expect(fake.online.cancelled()).toBe(1);
    });

    it.each([
      ["error", { status: "error" }],
      ["ok", { status: "ok", data: 1 }],
    ] satisfies [string, FetchResult<number>][])(
      "%sのとき、通信の復帰を待たず、復帰しても再取得しない",
      async (status, settled) => {
        // Given
        const { fake } = setup();
        fake.goOffline();
        const fetcher = vi.fn(
          async (): Promise<FetchResult<number>> => settled,
        );
        const { result } = renderHook(() =>
          useFetchResult(fetcher, fake.whenOnline),
        );
        await waitFor(() => expect(result.current.view.status).toBe(status));

        // When
        act(() => fake.returnOnline());

        // Then
        expect(fake.whenOnline).not.toHaveBeenCalled();
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(result.current.view.status).toBe(status);
      },
    );

    it("同じwhenOnlineで再描画しても、再度購読しない", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi.fn(
        async (): Promise<FetchResult<number>> => ({ status: "offline" }),
      );
      const { result, rerender } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      const subscribed = fake.whenOnline.mock.calls.length;

      // When
      rerender();

      // Then
      expect(fake.whenOnline).toHaveBeenCalledTimes(subscribed);
      expect(fake.online.cancelled()).toBe(0);
    });
  });

  describe("異常系", () => {
    it("offlineのままアンマウントすると購読を取り消し、その後の復帰では取得しない", async () => {
      // Given
      const { fake } = setup();
      fake.goOffline();
      const fetcher = vi
        .fn<() => Promise<FetchResult<number>>>()
        .mockResolvedValue({ status: "offline" });
      const { result, unmount } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );
      await waitFor(() => expect(result.current.view.status).toBe("offline"));
      unmount();

      // When
      fake.returnOnline();

      // Then
      expect(fake.online.cancelled()).toBe(1);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("fetcherがrejectすると、loadingに固定せずerrorにする", async () => {
      // Given
      const { fake } = setup();
      const fetcher = vi.fn(async (): Promise<FetchResult<number>> => {
        throw new Error("boom");
      });

      // When
      const { result } = renderHook(() =>
        useFetchResult(fetcher, fake.whenOnline),
      );

      // Then
      await waitFor(() =>
        expect(result.current.view).toEqual({
          status: "error",
        }),
      );
    });
  });
});
