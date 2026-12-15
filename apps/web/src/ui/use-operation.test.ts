import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useOperation } from "./use-operation";

type Result = { status: "ok" } | { status: "error" };

const failureOf = (result: Result) =>
  result.status === "ok" ? null : "失敗しました";

function setup() {
  return renderHook(() => useOperation<string, string>());
}

describe("useOperation", () => {
  it("結果が出る前は送った操作を処理中にする", async () => {
    // Given
    const { result } = setup();
    const reply = Promise.withResolvers<Result>();

    // When
    let sent: Promise<Result> = Promise.resolve({ status: "error" });
    act(() => {
      sent = result.current.run("保存", () => reply.promise, failureOf);
    });

    // Then
    expect(result.current.pending).toBe("保存");
    await act(async () => reply.resolve({ status: "ok" }));
    expect(await sent).toEqual({ status: "ok" });
    expect(result.current.pending).toBeNull();
  });

  it("結果が出ると処理中を解き、結果から決めた失敗を持つ", async () => {
    // Given
    const { result } = setup();
    const send = vi.fn(async (): Promise<Result> => ({ status: "error" }));

    // When
    await act(() => result.current.run("保存", send, failureOf));

    // Then
    expect(result.current.pending).toBeNull();
    expect(result.current.failure).toBe("失敗しました");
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

  it("ブラウザの履歴で戻って(bfcache)画面が復元されると、保った処理中を解く", async () => {
    // Given
    const { result } = setup();
    await act(() =>
      result.current.run(
        "作成",
        async (): Promise<Result> => ({ status: "ok" }),
        failureOf,
        () => true,
      ),
    );

    // When
    act(() => {
      window.dispatchEvent(new PageTransitionEvent("pageshow"));
    });
    expect(result.current.pending).toBe("作成");
    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
    });

    // Then
    expect(result.current.pending).toBeNull();
  });
});
