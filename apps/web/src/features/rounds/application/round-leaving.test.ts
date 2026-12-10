import { describe, expect, it, vi } from "vitest";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import { ROUNDS_HISTORY_RETURN_PATH, ROUNDS_PATH } from "@/routes";
import {
  roundDisabledOperation,
  statusOperation,
} from "../domain/round-progress";
import { createFakeUniqueIds } from "./fake-unique-ids-test-helpers";
import { createRoundLeaving } from "./round-leaving";

// 追記の呼び出しと遷移の順序を、1つの列に積んで観測する。追記の保存は終わらない(待たずに進むことを確かめるため)。
function setup() {
  const calls: string[] = [];
  const append = vi.fn((_roundId: string, _operation: unknown) => {
    calls.push("append");
    return new Promise<void>(() => {});
  });
  const { pageNavigation } = createFakePageNavigation({ log: calls });
  const { ids, issued } = createFakeUniqueIds();
  const leaving = createRoundLeaving({ hub: { append }, ids, pageNavigation });
  return { leaving, append, calls, issued };
}

describe("createRoundLeaving", () => {
  it("completeRoundは、状態を完了にする操作を追記し、端末への保存の完了を待たずにホームへ進む", () => {
    // Given
    const { leaving, append, calls, issued } = setup();

    // When
    leaving.completeRound("round-1");

    // Then
    expect(append).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      statusOperation("round-1", "completed", issued()[0]),
    );
    expect(calls).toEqual(["append", `go:${ROUNDS_PATH}`]);
  });

  it("deleteRoundは、削除の操作を追記し、画面を移らない", () => {
    // Given
    const { leaving, append, calls, issued } = setup();

    // When
    leaving.deleteRound("round-1");

    // Then
    expect(append).toHaveBeenCalledExactlyOnceWith(
      "round-1",
      roundDisabledOperation("round-1", issued()[0]),
    );
    expect(calls).toEqual(["append"]);
  });

  it.each([
    ["ホーム", "home", ROUNDS_PATH],
    ["履歴", "history", ROUNDS_HISTORY_RETURN_PATH],
  ] as const)(
    "deleteRoundAndLeaveは、削除の操作を追記し、端末への保存の完了を待たずに遷移元(%s)へ置き換えて移る",
    (_label, origin, path) => {
      // Given
      const { leaving, append, calls, issued } = setup();

      // When
      leaving.deleteRoundAndLeave("round-1", origin);

      // Then
      expect(append).toHaveBeenCalledExactlyOnceWith(
        "round-1",
        roundDisabledOperation("round-1", issued()[0]),
      );
      expect(calls).toEqual(["append", `replace:${path}`]);
    },
  );
});
