import { describe, expect, it } from "vitest";
import { UNREACHABLE } from "./auth-operations";
import {
  beginSignOut,
  endSignOut,
  expireSignOut,
  initialSessionEndFlow,
  leave,
  lostByStatus,
  startSignOut,
} from "./session-end-flow";

describe("lostByStatus", () => {
  it.each([
    ["unauthenticated", true],
    ["authenticated", false],
    ["unknown", false],
  ] as const)("%sのとき、喪失かを決める", (status, expected) => {
    // Given

    // When
    const result = lostByStatus(status);

    // Then
    expect(result).toBe(expected);
  });
});

describe("beginSignOut", () => {
  it("実行中にして、サインアウトを始める", () => {
    // Given
    const state = initialSessionEndFlow;

    // When
    const result = beginSignOut(state);

    // Then
    expect(result).toEqual({ running: true, generation: 1 });
  });

  it("サインアウトの実行中は、状態を変えずに開始しない", () => {
    // Given
    const running = beginSignOut(initialSessionEndFlow);

    // When
    const result = beginSignOut(running);

    // Then
    expect(result).toBe(running);
  });

  it("完了または失敗で実行中が解かれた後は、再び開始できる", () => {
    // Given
    const failed = endSignOut(beginSignOut(initialSessionEndFlow), {
      status: "authenticated",
      failure: null,
    }).state;

    // When
    const result = beginSignOut(failed);

    // Then
    expect(result).toEqual({ running: true, generation: 2 });
  });
});

describe("startSignOut", () => {
  it("オンラインで未実行なら、実行中にして開始する", () => {
    // Given
    const state = initialSessionEndFlow;

    // When
    const result = startSignOut(state, false);

    // Then
    expect(result).toEqual({
      state: { running: true, generation: 1 },
      started: true,
      failure: null,
    });
  });

  it("オフラインで未実行なら、状態も世代も変えずに、offlineの失敗で開始しない", () => {
    // Given
    const state = initialSessionEndFlow;

    // When
    const result = startSignOut(state, true);

    // Then
    expect(result.state).toBe(state);
    expect(result.started).toBe(false);
    expect(result.failure).toEqual({ kind: "offline" });
  });

  it("オフラインでも実行中なら、offlineの失敗にせず、状態を変えずに開始しない", () => {
    // Given
    const running = beginSignOut(initialSessionEndFlow);

    // When
    const result = startSignOut(running, true);

    // Then
    expect(result.state).toBe(running);
    expect(result.started).toBe(false);
    expect(result.failure).toBeNull();
  });

  it("オフラインで拒否した後、オンラインになれば、世代が進まずに開始できる", () => {
    // Given
    const rejected = startSignOut(initialSessionEndFlow, true).state;

    // When
    const result = startSignOut(rejected, false);

    // Then
    expect(result.state).toEqual({ running: true, generation: 1 });
    expect(result.started).toBe(true);
  });
});

describe("endSignOut", () => {
  describe("呼び出しの後の読み取りが未認証の場合", () => {
    it.each([
      ["呼び出しの失敗が無い", null],
      ["通信の失敗", UNREACHABLE],
      ["認証サービスの拒否", { kind: "rate_limited" }],
    ] as const)("%sでも、完了とし、実行中を解く", (_name, failure) => {
      // Given
      const state = beginSignOut(initialSessionEndFlow);

      // When
      const result = endSignOut(state, {
        status: "unauthenticated",
        failure,
      });

      // Then
      expect(result).toEqual({
        state: { running: false, generation: 1 },
        result: { kind: "completed" },
      });
    });
  });

  describe.each([
    ["認証済み", "authenticated"],
    ["不明", "unknown"],
  ] as const)("呼び出しの後の読み取りが%sの場合", (_name, status) => {
    it("呼び出しの失敗があれば、その失敗として失敗にし、実行中を解く", () => {
      // Given
      const state = beginSignOut(initialSessionEndFlow);

      // When
      const result = endSignOut(state, {
        status,
        failure: { kind: "rate_limited" },
      });

      // Then
      expect(result).toEqual({
        state: { running: false, generation: 1 },
        result: { kind: "failed", failure: { kind: "rate_limited" } },
      });
    });

    it("呼び出しの失敗が無ければ、通信エラーとして失敗にする", () => {
      // Given
      const state = beginSignOut(initialSessionEndFlow);

      // When
      const result = endSignOut(state, {
        status,
        failure: null,
      });

      // Then
      expect(result.result).toEqual({ kind: "failed", failure: UNREACHABLE });
    });
  });
});

describe("leave", () => {
  it("サインアウトの実行中でなければ、行き先をそのまま返す", () => {
    // Given
    const state = initialSessionEndFlow;

    // When
    const result = leave(state, "/signin?returnTo=%2Frounds");

    // Then
    expect(result).toBe("/signin?returnTo=%2Frounds");
  });

  it("サインアウトの実行中は、行き先があっても返さない(状態を変えない)", () => {
    // Given
    const running = beginSignOut(initialSessionEndFlow);

    // When
    const result = leave(running, "/signin");

    // Then
    expect(result).toBeNull();
  });

  it("サインアウトの失敗で実行中が解かれた後は、行き先を返す", () => {
    // Given
    const settled = endSignOut(beginSignOut(initialSessionEndFlow), {
      status: "authenticated",
      failure: null,
    }).state;

    // When
    const result = leave(settled, "/signin");

    // Then
    expect(result).toBe("/signin");
  });
});

describe("expireSignOut", () => {
  it("実行中を解き、世代を進め、通信エラーの失敗を返す", () => {
    // Given
    const running = beginSignOut(initialSessionEndFlow);

    // When
    const expired = expireSignOut(running);

    // Then
    expect(expired).toEqual({
      state: { running: false, generation: running.generation + 1 },
      result: { kind: "failed", failure: UNREACHABLE },
    });
  });
});
