import { describe, expect, it, vi } from "vitest";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createRoundSync, type Visibility } from "./round-sync";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// 同期の制御は、いつ一括の取得を行うかを決める。記録、送信器、取得、契機の源は偽で差し替える。
function setup(initialUserId: string | null = "user-1") {
  const calls: string[] = [];
  const hub = {
    start: vi.fn((_userId: string | null) => {
      calls.push("hub.start");
    }),
  };
  const sender = {
    start: vi.fn(() => {
      calls.push("sender.start");
    }),
  };
  const refreshAll = vi.fn(async (): Promise<void> => {});
  const visible = new Set<() => void>();
  const visibility: Visibility = {
    onVisible: (listener) => {
      visible.add(listener);
    },
  };
  const connectivity = createFakeConnectivity();
  const sync = createRoundSync({
    hub,
    sender,
    refreshing: { refreshAll },
    identityReader: { read: () => initialUserId },
    connectivity,
    visibility,
  });
  return {
    sync,
    calls,
    hub,
    refreshAll,
    connectivity,
    fireVisible: () => {
      for (const listener of [...visible]) listener();
    },
  };
}

describe("開始", () => {
  it("端末の識別情報の利用者で記録を起動してから送信器を起動し、一括の取得を1回行う", async () => {
    // Given
    const t = setup("user-7");

    // When
    t.sync.start();
    await flush();

    // Then
    expect(t.calls).toEqual(["hub.start", "sender.start"]);
    expect(t.hub.start).toHaveBeenCalledExactlyOnceWith("user-7");
    expect(t.refreshAll).toHaveBeenCalledTimes(1);
  });
});

describe("一括の取得の契機", () => {
  it("通信の復帰と画面が見える状態になったときに、一括の取得を行う", async () => {
    // Given
    const t = setup();
    t.sync.start();
    await flush();

    // When
    t.connectivity.goOnline();
    await flush();
    t.fireVisible();
    await flush();

    // Then
    expect(t.refreshAll).toHaveBeenCalledTimes(3);
  });

  it("実行中に届いた契機は、完了後に1回だけやり直す(同時に1回まで)", async () => {
    // Given
    const t = setup();
    const first = Promise.withResolvers<void>();
    t.refreshAll.mockReturnValueOnce(first.promise);
    t.sync.start();
    await flush();

    // When
    t.fireVisible();
    t.fireVisible();
    t.connectivity.goOnline();
    await flush();
    const whileRunning = t.refreshAll.mock.calls.length;
    first.resolve();
    await flush();

    // Then
    expect(whileRunning).toBe(1);
    expect(t.refreshAll).toHaveBeenCalledTimes(2);
  });

  it("一括の取得が投げても、次の契機で一括の取得を行う", async () => {
    // Given
    const t = setup();
    t.refreshAll.mockRejectedValueOnce(new Error("idb"));
    t.sync.start();
    await flush();

    // When
    t.connectivity.goOnline();
    await flush();

    // Then
    expect(t.refreshAll).toHaveBeenCalledTimes(2);
  });
});
