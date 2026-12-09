import { describe, expect, it } from "vitest";
import { withSaved } from "./fetch-status";

describe("withSaved", () => {
  const saved = "保存済み";

  it.each([
    ["取得中", { status: "loading" }],
    ["オフライン", { status: "offline" }],
    ["エラー", { status: "error" }],
  ] as const)(
    "%sのとき、保存済みがあれば保存済みをokとして見せる",
    (_name, view) => {
      // Given
      // When
      const shown = withSaved(view, saved);

      // Then
      expect(shown).toEqual({ status: "ok", data: saved });
    },
  );

  it("取得できたときは、保存済みがあっても取得の結果を見せる", () => {
    // Given
    const fetched = { status: "ok", data: "取得" } as const;

    // When
    const shown = withSaved(fetched, saved);

    // Then
    expect(shown).toBe(fetched);
  });

  it("保存済みが無いときは、取得中も失敗もそのまま見せる", () => {
    // Given
    const offline = { status: "offline" } as const;

    // When
    const shown = withSaved(offline, null);

    // Then
    expect(shown).toBe(offline);
  });
});
