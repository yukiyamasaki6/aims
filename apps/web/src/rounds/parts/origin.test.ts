import { describe, expect, it } from "vitest";
import { ROUNDS_HISTORY_RETURN_PATH, ROUNDS_PATH, roundPath } from "@/routes";
import { originPathOf, roundOriginOf } from "./origin";

describe("roundOriginOf", () => {
  it("from=historyは履歴を返す", () => {
    // Given
    const search = "?from=history";

    // When
    const origin = roundOriginOf(search);

    // Then
    expect(origin).toBe("history");
  });

  it("履歴から開く詳細の経路の検索部は、履歴を返す", () => {
    // Given
    const search = new URL(roundPath("r-1", "history"), "http://x").search;

    // When
    const origin = roundOriginOf(search);

    // Then
    expect(origin).toBe("history");
  });

  it.each([
    ["クエリが無い", ""],
    ["fromが無い", "?other=1"],
    ["未知の値", "?from=home"],
    ["大文字の違い", "?from=History"],
    ["前後の空白", "?from=%20history"],
  ])("%sときは、ホームとして扱う", (_case, search) => {
    // Given

    // When
    const origin = roundOriginOf(search);

    // Then
    expect(origin).toBe("home");
  });
});

describe("originPathOf", () => {
  it("ホームはホームの経路、履歴は戻りの印のある履歴の経路を返す", () => {
    // Given
    const origins = ["home", "history"] as const;

    // When
    const paths = origins.map(originPathOf);

    // Then
    expect(paths).toEqual([ROUNDS_PATH, ROUNDS_HISTORY_RETURN_PATH]);
  });
});
