// 通信が要る操作の型(重ならない、離れた後は結果を使わない)を、画面が組み合わせる形(操作の場所の門 + 取得・操作の実行)で確かめる。
// オフライン、時間の上限、不明を成功にしないことは、取得・操作の実行のテストが確かめる。
import { describe, expect, it, vi } from "vitest";
import type { QueryOutcome } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createContentFetcher, createOperationGate } from ".";
import { createFakeSignedInReader } from "./signed-in-reader-test-helpers";

type Written = QueryOutcome<{ id: string }>;

function setup() {
  const fetcher = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity: createFakeConnectivity(),
    clock: createManualClock(),
  });
  const gate = createOperationGate();
  // 画面が1つの操作を送る形。結果が出たら(離れていなければ)表示する。
  const shown: unknown[] = [];
  async function operate(send: () => Promise<Written>) {
    const gated = await gate.run(() => fetcher.fetchContent(send));
    if (gated.status === "done") shown.push(gated.result);
    return gated;
  }
  return { gate, operate, shown };
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

describe("通信が要る操作", () => {
  it("結果が出る前に同じ場所の操作を繰り返しても、送るのは1回で、結果も1回だけ表示する", async () => {
    // Given
    const { operate, shown } = setup();
    const reply = deferred<Written>();
    const send = vi.fn(() => reply.promise);

    // When
    const first = operate(send);
    const second = await operate(send);
    const third = await operate(send);
    reply.resolve({ status: "ok", data: { id: "a" } });
    const done = await first;

    // Then
    expect(second).toEqual({ status: "busy" });
    expect(third).toEqual({ status: "busy" });
    expect(send).toHaveBeenCalledOnce();
    expect(done.status).toBe("done");
    expect(shown).toEqual([
      { status: "ok", data: { id: "a" }, userId: "user-1" },
    ]);
  });

  it("結果が出た後は、同じ場所の操作をもう1度送れる", async () => {
    // Given
    const { operate } = setup();
    const send = vi.fn(async (): Promise<Written> => ({ status: "failed" }));

    // When
    await operate(send);
    await operate(send);

    // Then
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("応答を待つ間に画面を離れると、届いた結果を表示にも移動にも使わず、離れた後の操作は送らない", async () => {
    // Given
    const { operate, gate, shown } = setup();
    const reply = deferred<Written>();
    const send = vi.fn(() => reply.promise);
    const pending = operate(send);

    // When
    gate.leave();
    reply.resolve({ status: "ok", data: { id: "a" } });
    const result = await pending;
    const after = await operate(send);

    // Then
    expect(result).toEqual({ status: "left" });
    expect(after).toEqual({ status: "left" });
    expect(send).toHaveBeenCalledOnce();
    expect(shown).toEqual([]);
  });

  it("送る処理が拒否すると、拒否を伝え、同じ場所の操作をもう1度送れるようにする", async () => {
    // Given
    const gate = createOperationGate();
    const failure = new Error("boom");
    const send = vi.fn(async () => "ok");

    // When
    const rejected = await gate
      .run(async () => {
        throw failure;
      })
      .catch((reason: unknown) => reason);
    const again = await gate.run(send);

    // Then
    expect(rejected).toBe(failure);
    expect(again).toEqual({ status: "done", result: "ok" });
  });
});
