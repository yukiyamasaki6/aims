import { describe, expect, it } from "vitest";
import {
  isHistoryReturn,
  originPathOf,
  roundIdOfPath,
  roundOriginOf,
} from "@/features/rounds/domain/round-routes";

const ID = "123e4567-e89b-12d3-a456-426614174000";

describe("roundIdOfPath", () => {
  it("/rounds/<UUID>からIDを取り出す", () => {
    // Given

    // When
    const id = roundIdOfPath(`/rounds/${ID}`);

    // Then
    expect(id).toBe(ID);
  });

  it("大文字のUUIDも受け付ける", () => {
    // Given

    // When
    const id = roundIdOfPath(`/rounds/${ID.toUpperCase()}`);

    // Then
    expect(id).toBe(ID.toUpperCase());
  });

  it.each([
    ["プレースホルダー", "/rounds/_"],
    ["UUIDでないID", "/rounds/abc"],
    ["UUIDに余分な文字が続く", `/rounds/${ID}x`],
    ["配下のパス", `/rounds/${ID}/edit`],
  ])("%sはnullを返す", (_name, pathname) => {
    // Given

    // When
    const id = roundIdOfPath(pathname);

    // Then
    expect(id).toBeNull();
  });
});

describe("roundOriginOf", () => {
  it("from=historyは履歴を返す", () => {
    // Given

    // When
    const origin = roundOriginOf("?from=history");

    // Then
    expect(origin).toBe("history");
  });

  it.each([
    ["クエリがない", ""],
    ["未知の値", "?from=other"],
  ])("%sはホームを返す", (_name, search) => {
    // Given

    // When
    const origin = roundOriginOf(search);

    // Then
    expect(origin).toBe("home");
  });
});

describe("originPathOf", () => {
  it.each([
    ["home", "/rounds"],
    ["history", "/rounds/history?return=1"],
  ] as const)("遷移元%sの戻り先は%sである", (origin, expected) => {
    // Given

    // When
    const path = originPathOf(origin);

    // Then
    expect(path).toBe(expected);
  });
});

describe("isHistoryReturn", () => {
  it("印は戻ったと判定する", () => {
    // Given

    // When
    const returned = isHistoryReturn("return=1");

    // Then
    expect(returned).toBe(true);
  });

  it("印がなければ戻ったと判定しない", () => {
    // Given

    // When
    const returned = isHistoryReturn("");

    // Then
    expect(returned).toBe(false);
  });
});
