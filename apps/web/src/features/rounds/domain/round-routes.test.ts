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
    ["別のパス", `/other/${ID}`],
    ["空", ""],
  ])("%sはnullを返す", (_name, pathname) => {
    // Given

    // When
    const id = roundIdOfPath(pathname);

    // Then
    expect(id).toBeNull();
  });
});

describe("roundOriginOf", () => {
  it.each([
    ["from=historyだけ", "?from=history"],
    ["他のクエリと並ぶfrom=history", "?a=1&from=history"],
  ])("%sは履歴を返す", (_name, search) => {
    // Given

    // When
    const origin = roundOriginOf(search);

    // Then
    expect(origin).toBe("history");
  });

  it.each([
    ["クエリがない", ""],
    ["fromがない", "?a=1"],
    ["未知の値", "?from=other"],
    ["home", "?from=home"],
    ["空の値", "?from="],
    ["大文字小文字が違う値", "?from=History"],
    ["同じ値の重複", "?from=history&from=history"],
    ["異なる値の重複", "?from=history&from=home"],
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
  it.each([
    ["印だけ", "?return=1"],
    ["先頭の?がない印", "return=1"],
    ["他のクエリと並ぶ印", "?a=1&return=1"],
  ])("%sは戻ったと判定する", (_name, search) => {
    // Given

    // When
    const returned = isHistoryReturn(search);

    // Then
    expect(returned).toBe(true);
  });

  it.each([
    ["クエリがない", ""],
    ["印がない", "?a=1"],
    ["値が違う", "?return=0"],
    ["空の値", "?return="],
    ["名前が違う", "?returns=1"],
  ])("%sは戻ったと判定しない", (_name, search) => {
    // Given

    // When
    const returned = isHistoryReturn(search);

    // Then
    expect(returned).toBe(false);
  });
});
