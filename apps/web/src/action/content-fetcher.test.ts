import { describe, expect, it, vi } from "vitest";
import type { QueryOutcome } from "@/server";
import {
  createFakeConnectivity,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createContentFetcher, FETCH_TIMEOUT_MS, type SessionReading } from ".";
import { createFakeSignedInReader } from "./signed-in-reader-test-helpers";

const okResponse: QueryOutcome<{ id: string }> = {
  status: "ok",
  data: { id: "a" },
};
const authRejected: QueryOutcome<{ id: string }> = { status: "auth-rejected" };
const failed: QueryOutcome<{ id: string }> = { status: "failed" };
const unknown = { status: "unknown" } as const;
const authenticated = { status: "authenticated", userId: "u1" } as const;
const unauthenticated = { status: "unauthenticated" } as const;

type Reading = SessionReading;

function setup(
  options: {
    readings?: (Reading | (() => Promise<Reading>))[];
    offline?: boolean;
  } = {},
) {
  const clock = createManualClock();
  const connectivity = createFakeConnectivity(options.offline);
  const { sessionReader, readSession: read } = createFakeSignedInReader(
    options.readings ?? [authenticated],
  );
  const fetcher = createContentFetcher({
    sessionReader,
    connectivity,
    clock,
  });
  return { fetcher, clock, connectivity, read };
}

describe("fetchContent", () => {
  describe("正常系", () => {
    it("認証済みのとき、確かめたセッションでクエリし、結果を判定してその利用者を添えて返し、時間の上限の時計を取り消す", async () => {
      // Given
      const { fetcher, clock } = setup();
      const run = vi.fn(async () => okResponse);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "ok", data: { id: "a" }, userId: "u1" });
      expect(run).toHaveBeenCalledExactlyOnceWith({ userId: "u1" });
      expect(clock.pendingCount()).toBe(0);
    });

    it("クエリが認証の拒否で返ると、更新を強制して確かめ、新しいセッションで取り直した結果をその利用者を添えて返す", async () => {
      // Given
      const { fetcher, read } = setup({
        readings: [
          authenticated,
          { status: "authenticated", userId: "u1-refreshed" },
        ],
      });
      const run = vi
        .fn()
        .mockResolvedValueOnce(authRejected)
        .mockResolvedValueOnce(okResponse);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({
        status: "ok",
        data: { id: "a" },
        userId: "u1-refreshed",
      });
      expect(read).toHaveBeenLastCalledWith({ refresh: true });
      expect(run).toHaveBeenLastCalledWith({ userId: "u1-refreshed" });
    });

    it("クエリが失敗を返すと、オンラインなら原因を断定せずerrorにする", async () => {
      // Given
      const { fetcher } = setup();
      const run = async () => failed;

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "error" });
    });

    it("同じ取得器で続けて取得すると、取得のたびにサインインしている利用者を読み直す", async () => {
      // Given
      const { fetcher } = setup({
        readings: [
          { status: "authenticated", userId: "user-a" },
          { status: "authenticated", userId: "user-b" },
        ],
      });
      const run = vi.fn(async () => okResponse);

      // When
      await fetcher.fetchContent(run);
      await fetcher.fetchContent(run);

      // Then
      expect(run).toHaveBeenNthCalledWith(1, { userId: "user-a" });
      expect(run).toHaveBeenNthCalledWith(2, { userId: "user-b" });
    });
  });

  describe("異常系", () => {
    it("オフラインのとき、サインインの読み取りもクエリも呼ばずofflineにする", async () => {
      // Given
      const { fetcher, read } = setup({ offline: true });
      const run = vi.fn(async () => okResponse);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "offline" });
      expect(read).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    });

    it("未認証のとき、クエリを実行せず、通常の失敗と同じerrorにする", async () => {
      // Given
      const { fetcher } = setup({ readings: [unauthenticated] });
      const run = vi.fn(async () => okResponse);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({
        status: "error",
      });
      expect(run).not.toHaveBeenCalled();
    });

    it("サインインの状態を確かめられないとき、クエリを実行せずerrorにする", async () => {
      // Given
      const { fetcher } = setup({ readings: [unknown] });
      const run = vi.fn(async () => okResponse);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "error" });
      expect(run).not.toHaveBeenCalled();
    });

    it("クエリがauth-rejectedで返り、更新で未認証と分かると、errorにする", async () => {
      // Given
      const { fetcher } = setup({ readings: [authenticated, unauthenticated] });
      const run = vi.fn(async () => authRejected);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({
        status: "error",
      });
      expect(run).toHaveBeenCalledTimes(1);
    });

    it("更新で確かめた後の取り直しも認証の拒否で返ると、サインインを求めずerrorにし、3回目は取り直さない", async () => {
      // Given
      const { fetcher, read } = setup();
      const run = vi.fn(async () => authRejected);

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "error" });
      expect(run).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it("クエリが時間内に終わらないときも、errorにする", async () => {
      // Given
      const { fetcher, clock } = setup();
      const pending = fetcher.fetchContent(() => new Promise<never>(() => {}));

      // When
      await clock.advanceAsync(FETCH_TIMEOUT_MS - 1);
      const early = await Promise.race([pending, Promise.resolve("running")]);
      await clock.advanceAsync(1);

      // Then
      expect(early).toBe("running");
      await expect(pending).resolves.toEqual({
        status: "error",
      });
    });

    it("サインインの読み取りが時間内に終わらないと(onLineがtrueのまま通信できない場合)、クエリを実行せずerrorにする", async () => {
      // Given
      const { fetcher, clock } = setup({
        readings: [() => new Promise<Reading>(() => {})],
      });
      const run = vi.fn(async () => okResponse);
      const pending = fetcher.fetchContent(run);

      // When
      await clock.advanceAsync(FETCH_TIMEOUT_MS);

      // Then
      await expect(pending).resolves.toEqual({ status: "error" });
      expect(run).not.toHaveBeenCalled();
    });

    it.each([
      ["クエリが失敗を返す", async () => failed],
      [
        "クエリが例外を投げる",
        async () => {
          throw new Error("boom");
        },
      ],
    ])(
      "取得中に回線が落ちて切断になり、%sと、offlineにする",
      async (_name, query) => {
        // Given
        const { fetcher, connectivity } = setup();
        const run = async () => {
          connectivity.goOffline();
          return query();
        };

        // When
        const result = await fetcher.fetchContent(run);

        // Then
        expect(result).toEqual({ status: "offline" });
      },
    );

    it("取得中に回線が落ちて切断になり、クエリが時間内に終わらないと、offlineにする", async () => {
      // Given
      const { fetcher, connectivity, clock } = setup();
      const pending = fetcher.fetchContent(() => {
        connectivity.goOffline();
        return new Promise<never>(() => {});
      });

      // When
      await clock.advanceAsync(FETCH_TIMEOUT_MS);

      // Then
      await expect(pending).resolves.toEqual({ status: "offline" });
    });

    it("サインインの読み取りが確かめられなかった時点で切断なら、offlineにする", async () => {
      // Given
      const connectivity = createFakeConnectivity();
      const fetcher = createContentFetcher({
        sessionReader: createFakeSignedInReader([
          async () => {
            connectivity.goOffline();
            return unknown;
          },
        ]).sessionReader,
        connectivity,
        clock: createManualClock(),
      });

      // When
      const result = await fetcher.fetchContent(async () => okResponse);

      // Then
      expect(result).toEqual({ status: "offline" });
    });

    it("クエリが例外を投げると、固定文のerrorにする", async () => {
      // Given
      const { fetcher } = setup();
      const run = async () => {
        throw new Error("internal detail");
      };

      // When
      const result = await fetcher.fetchContent(run);

      // Then
      expect(result).toEqual({ status: "error" });
    });
  });
});
