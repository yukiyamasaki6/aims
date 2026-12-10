// 通信が要る操作の型(重ならない、オフラインでは送らない、時間の上限、不明を成功にしない、離れた後は結果を使わない)を、
// 画面が組み合わせる形(操作の場所の門 + 取得・操作の実行)で確かめる。
import { describe, expect, it, vi } from "vitest";
import type { QueryOutcome } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createContentFetcher, createOperationGate, FETCH_TIMEOUT_MS } from ".";
import { createFakeSignedInReader } from "./signed-in-reader-test-helpers";

type Written = QueryOutcome<{ id: string }>;

function setup(options: { offline?: boolean } = {}) {
  const clock = createManualClock();
  const connectivity = createFakeConnectivity(options.offline);
  const fetcher = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity,
    clock,
  });
  const gate = createOperationGate();
  // 画面が1つの操作を送る形。結果が出たら(離れていなければ)表示する。
  const shown: unknown[] = [];
  async function operate(send: () => Promise<Written>) {
    const gated = await gate.run(() => fetcher.fetchContent(send));
    if (gated.status === "done") shown.push(gated.result);
    return gated;
  }
  return { clock, connectivity, gate, operate, shown };
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

describe("通信が要る操作", () => {
  it("結果が出る前に同じ場所の操作を繰り返しても、送るのは1回で、結果も1回だけ表示する", async () => {
    // Given
    const { operate, gate, shown } = setup();
    const reply = deferred<Written>();
    const send = vi.fn(() => reply.promise);

    // When
    const first = operate(send);
    const second = await operate(send);
    const third = await operate(send);
    const busyWhileWaiting = gate.busy();
    reply.resolve({ status: "ok", data: { id: "a" } });
    const done = await first;

    // Then
    expect(second).toEqual({ status: "busy" });
    expect(third).toEqual({ status: "busy" });
    expect(busyWhileWaiting).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(done.status).toBe("done");
    expect(shown).toEqual([
      { status: "ok", data: { id: "a" }, userId: "user-1" },
    ]);
    expect(gate.busy()).toBe(false);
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

  it("オフラインでは送らず、端末に残して後で送ることもせず、オフラインの結果を表示する", async () => {
    // Given
    const { operate, connectivity, shown } = setup({ offline: true });
    const send = vi.fn(async (): Promise<Written> => ({ status: "failed" }));

    // When
    await operate(send);
    connectivity.goOnline();

    // Then
    expect(send).not.toHaveBeenCalled();
    expect(shown).toEqual([{ status: "offline" }]);
  });

  it("応答が届かないまま時間の上限が来ると、成功にせず失敗を表示し、もう1度送れるようになる", async () => {
    // Given
    const { operate, clock, gate, shown } = setup();
    const send = vi.fn(() => new Promise<Written>(() => {}));
    const pending = operate(send);

    // When
    await clock.advanceAsync(FETCH_TIMEOUT_MS);
    await pending;

    // Then
    expect(shown).toEqual([{ status: "error" }]);
    expect(gate.busy()).toBe(false);
  });

  it("送った後に通信が切れて応答が届かないと、成功にせずオフラインを表示する", async () => {
    // Given
    const { operate, connectivity, shown } = setup();

    // When
    await operate(async () => {
      connectivity.goOffline();
      return { status: "comm-failure" };
    });

    // Then
    expect(shown).toEqual([{ status: "offline" }]);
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

  it("送る処理が拒否すると、拒否を伝え、実行中を解く", async () => {
    // Given
    const gate = createOperationGate();
    const failure = new Error("boom");

    // When
    const running = gate.run(async () => {
      throw failure;
    });

    // Then
    await expect(running).rejects.toBe(failure);
    expect(gate.busy()).toBe(false);
  });
});
