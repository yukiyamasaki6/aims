import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBrowserClock,
  createBrowserConnectivity,
  createBrowserUniqueIds,
  createBrowserVisibility,
} from ".";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("createBrowserClock", () => {
  // ブラウザのsetTimeoutを実際に使う実装のため、偽のタイマーを使う。
  it("nowは現在の時刻を返す", () => {
    // Given
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-15T00:00:00Z"));

    // When
    const now = createBrowserClock().now();

    // Then
    expect(now).toBe(new Date("2026-09-15T00:00:00Z").getTime());
  });

  it.each([
    ["Asia/Tokyo", "2026-01-15T00:00:00Z", 540],
    ["America/Los_Angeles", "2026-01-15T00:00:00Z", -480],
    ["America/Los_Angeles", "2026-07-15T00:00:00Z", -420],
    ["UTC", "2026-01-15T00:00:00Z", 0],
  ])(
    "utcOffsetMinutesは、%sの%sの時点の時差(東が正、分)を返す",
    (timeZone, at, expected) => {
      // Given
      vi.useFakeTimers();
      vi.stubEnv("TZ", timeZone);
      vi.setSystemTime(new Date(at));

      // When
      const offset = createBrowserClock().utcOffsetMinutes();

      // Then
      expect(offset).toBe(expected);
    },
  );

  it("afterは指定した時間の後に1回だけ呼ぶ", () => {
    // Given
    vi.useFakeTimers();
    const run = vi.fn();
    createBrowserClock().after(1000, run);

    // When
    vi.advanceTimersByTime(999);
    const before = run.mock.calls.length;
    vi.advanceTimersByTime(1);
    vi.advanceTimersByTime(5000);

    // Then
    expect(before).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("返した取り消しを呼ぶと呼ばない。取り消しを2回呼んでも投げない", () => {
    // Given
    vi.useFakeTimers();
    const run = vi.fn();
    const cancel = createBrowserClock().after(1000, run);

    // When
    cancel();
    cancel();
    vi.advanceTimersByTime(5000);

    // Then
    expect(run).not.toHaveBeenCalled();
  });
});

describe("createBrowserConnectivity", () => {
  it.each([
    [false, true],
    [true, false],
  ])("navigator.onLineが%sのとき、isOfflineは%sを返す", (onLine, expected) => {
    // Given
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(onLine);

    // When
    const result = createBrowserConnectivity().isOffline();

    // Then
    expect(result).toBe(expected);
  });

  it("通信が戻ったとき(onlineイベント)に知らせ、返す関数で解除する", () => {
    // Given
    const listener = vi.fn();
    const stop = createBrowserConnectivity().onOnline(listener);

    // When
    window.dispatchEvent(new Event("online"));
    stop();
    window.dispatchEvent(new Event("online"));

    // Then
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("onlineの購読は、offlineイベントでは呼ばれない", () => {
    // Given
    const listener = vi.fn();
    const stop = createBrowserConnectivity().onOnline(listener);

    // When
    window.dispatchEvent(new Event("offline"));
    stop();

    // Then
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("createBrowserVisibility", () => {
  function setVisibility(state: "visible" | "hidden") {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  }

  it("見える状態になったときだけ呼び、隠れるときは呼ばない", () => {
    // Given
    const listener = vi.fn();
    createBrowserVisibility().onVisible(listener);

    // When
    setVisibility("hidden");
    const whileHidden = listener.mock.calls.length;
    setVisibility("visible");

    // Then
    expect(whileHidden).toBe(0);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("createBrowserUniqueIds", () => {
  it("next()は呼ぶたびに異なる、UUIDの形の文字列を返す", () => {
    // Given
    const ids = createBrowserUniqueIds();

    // When
    const first = ids.next();
    const second = ids.next();

    // Then
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(second).not.toBe(first);
  });

  it("生成の時点では実行環境の乱数に触れず、next()で初めて触れる", () => {
    // Given
    const randomUuid = vi.spyOn(crypto, "randomUUID");

    // When
    const ids = createBrowserUniqueIds();
    const touchedByCreate = randomUuid.mock.calls.length;
    ids.next();

    // Then
    expect(touchedByCreate).toBe(0);
    expect(randomUuid).toHaveBeenCalled();
  });
});
