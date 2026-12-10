import { describe, expect, it } from "vitest";
import { roundTables, roundUpdated } from "../../rules/round-op-test-helpers";
import { keepsRoundBase, type RoundBase } from ".";

function base(
  status: "in_progress" | "completed",
  readOnly = false,
): RoundBase {
  const tables = roundTables({ status });
  return { tables: { ...tables, round: { ...tables.round, readOnly } } };
}

describe("keepsRoundBase", () => {
  it("自分が所有者の入力中の写しは、変更が無くても端末に残す", () => {
    // Given
    const inProgress = base("in_progress");

    // When
    const kept = keepsRoundBase(inProgress, []);

    // Then
    expect(kept).toBe(true);
  });

  it("完了の写しは、変更が残るときだけ端末に残す", () => {
    // Given
    const completed = base("completed");

    // When
    const results = [
      keepsRoundBase(completed, []),
      keepsRoundBase(completed, [{ operation: roundUpdated() }]),
    ];

    // Then
    expect(results).toEqual([false, true]);
  });

  it("チームのメンバーとして読むだけのラウンドは、入力中でも変更が無ければ端末に残さない", () => {
    // Given
    const readOnly = base("in_progress", true);

    // When
    const kept = keepsRoundBase(readOnly, []);

    // Then
    expect(kept).toBe(false);
  });
});
