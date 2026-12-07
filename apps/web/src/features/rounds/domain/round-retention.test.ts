import { describe, expect, it } from "vitest";
import type { StreamRules } from "@/lib/local-op-log/contract/op-log-store";
import type { RoundBaseRecord } from "./round-base";
import { roundTablesFromServer } from "./round-op-test-helpers";
import {
  isRetainedForRefresh,
  isRoundInProgress,
  roundStreamRules,
} from "./round-retention";
import type { SyncOperation } from "./sync-events";

// 公開の契約(規則の引数)から、列の操作の型を得る。
type StreamEntry<Op extends { eventId: string }> = Parameters<
  StreamRules<Op, unknown>["keeps"]
>[1][number];

function record(
  overrides: { status?: "in_progress" | "completed" } = {},
): RoundBaseRecord {
  return {
    tables: roundTablesFromServer({
      status: overrides.status ?? "in_progress",
      roundConfig: {
        name: "午前練習",
        roundDate: "2026-09-15",
        format: "outdoor",
        bowType: "recurve",
      },
      distances: [],
      shots: [],
    }),
  };
}

const roundUpdated: SyncOperation = {
  type: "round.updated",
  eventId: "e1",
  roundId: "r1",
  changes: { name: "更新後" },
};
const disabledOp: SyncOperation = {
  type: "round.disabled",
  eventId: "e4",
  roundId: "r1",
};

function entry(
  operation: SyncOperation,
  confirmedFields?: string[] | null,
): StreamEntry<SyncOperation> {
  return { operation, confirmedFields };
}

describe("isRoundInProgress", () => {
  it("削除されておらず、状態が入力中のときだけ真になる", () => {
    // Given

    // When
    const results = (
      [
        { status: "in_progress", roundDisabled: false },
        { status: "completed", roundDisabled: false },
        { status: "in_progress", roundDisabled: true },
      ] as const
    ).map((round) => isRoundInProgress(round));

    // Then
    expect(results).toEqual([true, false, false]);
  });
});

describe("roundStreamRules.keeps", () => {
  // 自分が所有者でない(読むだけの)ベース。
  function readOnlyRecord(
    status: "in_progress" | "completed",
  ): RoundBaseRecord {
    const owned = record({ status });
    return {
      ...owned,
      tables: {
        ...owned.tables,
        owners: [{ user_id: "user-other", shooter_number: 1, name: "佐藤" }],
        round: { ...owned.tables.round, readOnly: true },
      },
    };
  }

  it("入力中のベースは、操作が無くても保持する", () => {
    // Given
    // When
    const result = roundStreamRules.keeps(record(), []);

    // Then
    expect(result).toBe(true);
  });

  it.each(["in_progress", "completed"] as const)(
    "読むだけの%sのベースは、操作が無ければ保持しない",
    (status) => {
      // Given

      // When
      const result = roundStreamRules.keeps(readOnlyRecord(status), []);

      // Then
      expect(result).toBe(false);
    },
  );

  it.each(["in_progress", "completed"] as const)(
    "読むだけの%sのベースは、未送信の操作が残れば保持する",
    (status) => {
      // Given

      // When
      const result = roundStreamRules.keeps(readOnlyRecord(status), [
        entry(roundUpdated),
      ]);

      // Then
      expect(result).toBe(true);
    },
  );

  it("完了のベースは、操作が残るときだけ保持する。操作は確定済みでも未確定でも同じ", () => {
    // Given
    const completed = record({ status: "completed" });

    // When
    const noOperations = roundStreamRules.keeps(completed, []);
    const confirmed = roundStreamRules.keeps(completed, [
      entry(roundUpdated, null),
    ]);
    const unsent = roundStreamRules.keeps(completed, [entry(roundUpdated)]);

    // Then
    expect(noOperations).toBe(false);
    expect(confirmed).toBe(true);
    expect(unsent).toBe(true);
  });

  it("ラウンドの削除の操作が残るときも、確定済みか未確定かによらず保持する", () => {
    // Given
    // When
    const unsent = roundStreamRules.keeps(record(), [entry(disabledOp)]);
    const confirmed = roundStreamRules.keeps(record(), [
      entry(disabledOp, null),
    ]);

    // Then
    expect(unsent).toBe(true);
    expect(confirmed).toBe(true);
  });
});

describe("isRetainedForRefresh", () => {
  const baseOf = () => record();

  it("作成が確定していて、ベースか操作を持つ組は、取得の対象にする", () => {
    // Given
    const withBase = { base: baseOf(), entries: [] };
    const withOperation = { base: undefined, entries: [entry(roundUpdated)] };
    const withBoth = { base: baseOf(), entries: [entry(roundUpdated, null)] };

    // When
    const results = [withBase, withOperation, withBoth].map(
      isRetainedForRefresh,
    );

    // Then
    expect(results).toEqual([true, true, true]);
  });

  it("ベースも操作も無い組と、ベースが削除の印(null)で操作が無い組は、対象にしない", () => {
    // Given
    const empty = { base: undefined, entries: [] };
    const marker = { base: null, entries: [] };

    // When
    const results = [empty, marker].map(isRetainedForRefresh);

    // Then
    expect(results).toEqual([false, false]);
  });

  it("確定していない作成を含む組は、サーバーにまだ無いため対象にしない。確定した作成は対象にする", () => {
    // Given
    const created: SyncOperation = {
      type: "round.created",
      eventId: "c1",
      roundId: "r1",
      name: "",
      roundDate: "2026-09-20",
      format: "outdoor",
      bowType: "recurve",
      creatorUserId: "user-1",
      distances: [],
    };

    // When
    const unconfirmed = isRetainedForRefresh({
      base: undefined,
      entries: [entry(created)],
    });
    const confirmed = isRetainedForRefresh({
      base: undefined,
      entries: [entry(created, null)],
    });

    // Then
    expect(unconfirmed).toBe(false);
    expect(confirmed).toBe(true);
  });

  it("ラウンドの削除を含む組も、削除の有無によらず同じ規則で対象にする(確定していない作成だけが対象外)", () => {
    // Given
    const withUnsentDeletion = { base: baseOf(), entries: [entry(disabledOp)] };
    const withAckedDeletion = {
      base: baseOf(),
      entries: [entry(disabledOp, null)],
    };

    // When
    const results = [withUnsentDeletion, withAckedDeletion].map(
      isRetainedForRefresh,
    );

    // Then
    expect(results).toEqual([true, true]);
  });
});
