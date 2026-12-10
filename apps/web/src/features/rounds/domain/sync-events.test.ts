import { describe, expect, it } from "vitest";
import {
  distanceCreated,
  roundDisabled,
  roundUpdated,
} from "./round-op-test-helpers";
import { hasRoundDeletion } from "./sync-events";

describe("hasRoundDeletion", () => {
  it("ラウンドの削除を含む列は真、含まない列は偽になる", () => {
    // Given

    // When
    const withDeletion = hasRoundDeletion([roundUpdated(), roundDisabled()]);
    const withoutDeletion = hasRoundDeletion([
      roundUpdated(),
      distanceCreated(),
    ]);
    const empty = hasRoundDeletion([]);

    // Then
    expect(withDeletion).toBe(true);
    expect(withoutDeletion).toBe(false);
    expect(empty).toBe(false);
  });
});
