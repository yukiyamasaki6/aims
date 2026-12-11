import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useOperation } from ".";

type Result = { status: "ok" } | { status: "error" };

const failureOf = (result: Result) =>
  result.status === "ok" ? null : "失敗しました";

function setup() {
  return renderHook(() => useOperation<string, string>());
}

describe("useOperation", () => {
  it("結果が出る前は送った操作を処理中にし、同じ場所の操作を繰り返しても送るのは1回である", async () => {
    // Given
    const { result } = setup();
    const reply = Promise.withResolvers<Result>();
    const send = vi.fn(() => reply.promise);

    // When
    let first: Promise<Result | undefined> = Promise.resolve(undefined);
    let second: Result | undefined;
    await act(async () => {
      first = result.current.run("保存", send, failureOf);
      second = await result.current.run("もう1度", send, failureOf);
    });

    // Then
    expect(second).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
    expect(result.current.pending).toBe("保存");
    await act(async () => reply.resolve({ status: "ok" }));
    expect(await first).toEqual({ status: "ok" });
  });

  it("結果が出ると処理中を解き、結果から決めた失敗を持ち、もう1度送れる", async () => {
    // Given
    const { result } = setup();
    const send = vi.fn(async (): Promise<Result> => ({ status: "error" }));

    // When
    await act(() => result.current.run("保存", send, failureOf));

    // Then
    expect(result.current.pending).toBeNull();
    expect(result.current.failure).toBe("失敗しました");
    await act(() => result.current.run("保存", send, failureOf));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("次の操作を始めると、前の失敗を消す", async () => {
    // Given
    const { result } = setup();
    await act(() =>
      result.current.run(
        "保存",
        async (): Promise<Result> => ({ status: "error" }),
        failureOf,
      ),
    );

    // When
    act(() => {
      void result.current.run(
        "保存",
        () => new Promise<never>(() => {}),
        failureOf,
      );
    });

    // Then
    expect(result.current.failure).toBeNull();
  });

  it("保つ結果(画面を移る操作の成功)では、処理中のままにする", async () => {
    // Given
    const { result } = setup();

    // When
    await act(() =>
      result.current.run(
        "作成",
        async (): Promise<Result> => ({ status: "ok" }),
        failureOf,
        (sent) => sent.status === "ok",
      ),
    );

    // Then
    expect(result.current.pending).toBe("作成");
    expect(result.current.failure).toBeNull();
  });

  it("応答を待つ間に画面を離れると、届いた結果を使わず、離れた後の操作は送らない", async () => {
    // Given
    const { result, unmount } = setup();
    const { run } = result.current;
    const reply = Promise.withResolvers<Result>();
    const send = vi.fn(() => reply.promise);
    const decide = vi.fn(failureOf);
    let waiting: Promise<Result | undefined> = Promise.resolve(undefined);
    act(() => {
      waiting = run("保存", send, decide);
    });

    // When
    unmount();
    reply.resolve({ status: "error" });

    // Then
    expect(await waiting).toBeUndefined();
    expect(await run("保存", send, decide)).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
    expect(decide).not.toHaveBeenCalled();
  });

  it("送る処理が拒否すると、拒否を伝え、同じ場所の操作をもう1度送れるようにする", async () => {
    // Given
    const { result } = setup();
    const failure = new Error("boom");

    // When
    const rejected = await act(() =>
      result.current
        .run(
          "保存",
          async (): Promise<Result> => {
            throw failure;
          },
          failureOf,
        )
        .catch((reason: unknown) => reason),
    );
    const again = await act(() =>
      result.current.run(
        "保存",
        async (): Promise<Result> => ({ status: "ok" }),
        failureOf,
      ),
    );

    // Then
    expect(rejected).toBe(failure);
    expect(again).toEqual({ status: "ok" });
  });
});
