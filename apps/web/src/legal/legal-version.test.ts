import { describe, expect, it } from "vitest";
import { japanDateOf, legalPageViewOf, legalVersionsOf } from ".";

describe("legalVersionsOf", () => {
  it("ファイル名から拡張子を除き、新しい順に版として返す", () => {
    // Given
    // When
    const versions = legalVersionsOf([
      "2025-01-01.md",
      "2026-04-01.md",
      "2024-02-29.md",
    ]);

    // Then
    expect(versions).toEqual(["2026-04-01", "2025-01-01", "2024-02-29"]);
  });
});

describe("japanDateOf", () => {
  it("日本時間の0時(UTCの15時)を境に、日付が翌日になる", () => {
    // Given
    // When
    const before = japanDateOf(new Date("2025-12-31T14:59:59.999Z"));
    const after = japanDateOf(new Date("2025-12-31T15:00:00.000Z"));

    // Then
    expect([before, after]).toEqual(["2025-12-31", "2026-01-01"]);
  });
});

describe("legalPageViewOf", () => {
  // 今日(2026-03-01)の時点で、未施行の版2つ、現行版、過去の版。
  const today = "2026-03-01";
  const versions = ["2027-01-01", "2026-04-01", "2025-06-01", "2025-01-01"];

  it("版が1つのとき、知らせと改定履歴を出さない", () => {
    // Given
    // When
    const view = legalPageViewOf(["2025-01-01"], today, null);

    // Then
    expect(view).toEqual({ version: "2025-01-01", notice: null, history: [] });
  });

  it("版が2つのとき、改定履歴を出す", () => {
    // Given
    // When
    const view = legalPageViewOf(["2025-06-01", "2025-01-01"], today, null);

    // Then
    expect(view?.history).toEqual([
      { version: "2025-06-01", status: "current" },
      { version: "2025-01-01", status: "past" },
    ]);
  });

  it("現行版の画面で未施行の版があるとき、最も早く施行される版を知らせ、全ての版を新しい順に区別して並べる", () => {
    // Given
    // When
    const view = legalPageViewOf(versions, today, null);

    // Then
    expect(view).toEqual({
      version: "2025-06-01",
      notice: { kind: "revision", version: "2026-04-01" },
      history: [
        { version: "2027-01-01", status: "upcoming" },
        { version: "2026-04-01", status: "upcoming" },
        { version: "2025-06-01", status: "current" },
        { version: "2025-01-01", status: "past" },
      ],
    });
  });

  it("現行版の画面で未施行の版が無いとき、知らせを出さない", () => {
    // Given
    // When
    const view = legalPageViewOf(["2025-06-01", "2025-01-01"], today, null);

    // Then
    expect(view?.version).toBe("2025-06-01");
    expect(view?.notice).toBeNull();
  });

  it.each([
    ["2026-04-01", { kind: "upcoming", version: "2026-04-01" }],
    ["2025-06-01", null],
    ["2025-01-01", { kind: "past" }],
  ])("版%sの画面は、その版を表示し、知らせは%oである", (requested, notice) => {
    // Given
    // When
    const view = legalPageViewOf(versions, today, requested);

    // Then
    expect(view?.version).toBe(requested);
    expect(view?.notice).toEqual(notice);
  });

  it("施行日の当日から、その版を現行版として扱う", () => {
    // Given
    // When
    const view = legalPageViewOf(versions, "2026-04-01", null);

    // Then
    expect(view?.version).toBe("2026-04-01");
    expect(view?.notice).toEqual({ kind: "revision", version: "2027-01-01" });
    expect(view?.history[1]).toEqual({
      version: "2026-04-01",
      status: "current",
    });
  });

  it.each([
    ["一覧に無い版の画面", versions, "2000-01-01"],
    ["施行日が到来した版が無い現行版の画面", ["2027-01-01"], null],
  ])("%sは、nullを返す", (_name, givenVersions, requested) => {
    // Given
    // When
    const view = legalPageViewOf(givenVersions, today, requested);

    // Then
    expect(view).toBeNull();
  });
});
