import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
} from "../domain/history-view-state";
import {
  createBrowserHistoryViewMemory,
  eraseHistoryViewMemory,
} from "./browser-history-view-memory";

const KEY = "aims:history-view";

// 表示していない単位の指定(距離の指定)も含めて、全項目が既定でない条件。
const saved: HistoryInput = {
  unit: "round",
  dateDirection: "asc",
  scoreDirection: "desc",
  format: "indoor",
  bowType: "compound",
  dateFrom: "2026-05-01",
  dateTo: "2026-05-31",
  distances: [
    { distance: 50, targetFaceId: "a1000000-0000-0000-0000-000000000001" },
    { distance: 30, targetFaceId: null },
  ],
  distanceRow: { distance: 30, targetFaceId: null },
  teamId: "b2000000-0000-0000-0000-0000000000c1",
  ownerIds: ["b2000000-0000-0000-0000-00000000000a"],
};

// 端末に最後にサインインした利用者。テストが差し替える。
let signedInUser: string | null;
const identityReader = { read: () => signedInUser };

beforeEach(() => {
  signedInUser = "user-1";
  window.sessionStorage.clear();
});

describe("createBrowserHistoryViewMemory", () => {
  describe("read", () => {
    it("同じ利用者が書いた条件を、表示していない単位の指定も含めてそのまま返す", () => {
      // Given
      createBrowserHistoryViewMemory(identityReader).write(saved);

      // When
      const input = createBrowserHistoryViewMemory(identityReader).read();

      // Then
      expect(input).toEqual(saved);
    });

    it("形の版と利用者のIDを添えて保存する", () => {
      // Given
      const memory = createBrowserHistoryViewMemory(identityReader);

      // When
      memory.write(saved);

      // Then
      expect(JSON.parse(window.sessionStorage.getItem(KEY) ?? "")).toEqual({
        version: 2,
        userId: "user-1",
        input: saved,
      });
    });

    it("何も書いていなければ、既定の条件を返す", () => {
      expect(createBrowserHistoryViewMemory(identityReader).read()).toEqual(
        DEFAULT_HISTORY_INPUT,
      );
    });

    it.each([
      [
        "前の形(版が無く、stateの中に得点の範囲と射数/エンドを持つ)",
        {
          userId: "user-1",
          state: {
            input: {
              ...saved,
              scoreMin: 0,
              distanceRow: {
                distance: 30,
                arrowsPerEnd: 3,
                targetFaceId: null,
              },
            },
          },
        },
      ],
      ["別の版", { version: 1, userId: "user-1", input: saved }],
      ["条件が無い", { version: 2, userId: "user-1" }],
      ["nullのJSON", null],
      ["オブジェクトでないJSON", "date"],
    ])("保存値が%sなら、例外にせず既定の条件を返す", (_name, value) => {
      // Given
      window.sessionStorage.setItem(KEY, JSON.stringify(value));

      // When
      const input = createBrowserHistoryViewMemory(identityReader).read();

      // Then
      expect(input).toEqual(DEFAULT_HISTORY_INPUT);
    });

    it("別の利用者が書いた条件は引き継がず、既定の条件を返す", () => {
      // Given
      createBrowserHistoryViewMemory(identityReader).write(saved);
      signedInUser = "user-2";

      // When
      const input = createBrowserHistoryViewMemory(identityReader).read();

      // Then
      expect(input).toEqual(DEFAULT_HISTORY_INPUT);
    });

    it("端末に利用者の記録がなければ、書いた条件があっても既定の条件を返す", () => {
      // Given
      createBrowserHistoryViewMemory(identityReader).write(saved);
      signedInUser = null;

      // When
      const input = createBrowserHistoryViewMemory(identityReader).read();

      // Then
      expect(input).toEqual(DEFAULT_HISTORY_INPUT);
    });
  });

  describe("write", () => {
    it("端末に利用者の記録がなければ、何も書かない", () => {
      // Given
      signedInUser = null;

      // When
      createBrowserHistoryViewMemory(identityReader).write(saved);

      // Then
      expect(window.sessionStorage.length).toBe(0);
    });
  });
});

describe("eraseHistoryViewMemory", () => {
  it("このタブの記憶が指定した利用者のものなら消し、既定の条件に戻る", () => {
    // Given
    const memory = createBrowserHistoryViewMemory(identityReader);
    memory.write(saved);

    // When
    eraseHistoryViewMemory("user-1");

    // Then
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(memory.read()).toEqual(DEFAULT_HISTORY_INPUT);
  });

  it("前の形の記憶も、利用者が同じなら消す", () => {
    // Given
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ userId: "user-1", state: { input: saved } }),
    );

    // When
    eraseHistoryViewMemory("user-1");

    // Then
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it("別の利用者の記憶は消さない", () => {
    // Given
    const memory = createBrowserHistoryViewMemory(identityReader);
    memory.write(saved);

    // When
    eraseHistoryViewMemory("user-2");

    // Then
    expect(memory.read()).toEqual(saved);
  });

  it("記憶が無いとき、投げない", () => {
    expect(() => eraseHistoryViewMemory("user-1")).not.toThrow();
  });
});
