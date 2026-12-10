import { describe, expect, it } from "vitest";
import type { SyncOperation } from "../../rules";
import {
  roundDisabled,
  roundTables,
  roundUpdated,
} from "../../rules/round-op-test-helpers";
import {
  appendPending,
  applySendResults,
  commitFetched,
  EMPTY_RECORD,
  hasUnsent,
  outboxOf,
  type RecordSendResult,
  type RoundRecord,
  recordOfStored,
  retireItems,
  type StoredGroup,
} from ".";

// 記録の値の規則(値の入出力)が対象で、変更の中身は問わないため、名前だけの更新を使う。
function op(id: string): SyncOperation {
  return roundUpdated({ eventId: id, changes: { name: id } });
}

function savedRecord(...operations: SyncOperation[]): RoundRecord {
  return appendPending(EMPTY_RECORD, operations);
}

const applied = (fields: string[] | null = null): RecordSendResult => ({
  applied: true,
  appliedFields: fields,
  hasRejectedFields: false,
});

const ids = (record: RoundRecord) => record.items.map((item) => item.eventId);

describe("appendPending", () => {
  it("1つの意図が作る複数の変更を、未確定の項目として列の後ろへ順に足す", () => {
    // Given
    const record = savedRecord(op("a"));
    const [b, c] = [op("b"), op("c")];

    // When
    const appended = appendPending(record, [b, c]);

    // Then
    expect(appended.items.slice(1)).toEqual([
      { eventId: "b", operation: b },
      { eventId: "c", operation: c },
    ]);
    expect(ids(record)).toEqual(["a"]);
  });
});

describe("recordOfStored", () => {
  it("保存の組の写しを記録の写しにし、行の確定の印を写す。確定していない行は未確定のままにする", () => {
    // Given
    const base = { tables: roundTables() };
    const group: StoredGroup = {
      base,
      entries: [
        { eventId: "a", operation: op("a"), confirmedFields: ["name"] },
        { eventId: "b", operation: op("b"), confirmedFields: null },
        { eventId: "c", operation: op("c") },
      ],
    };

    // When
    const record = recordOfStored(group);

    // Then
    expect(record.base).toBe(base);
    expect(record.items.map((item) => item.confirmedFields)).toEqual([
      ["name"],
      null,
      undefined,
    ]);
    expect(outboxOf(record).map((item) => item.eventId)).toEqual(["c"]);
  });
});

describe("commitFetched", () => {
  it("届いた写しに置き換え、控えの変更だけを外し、控えに無い確定済みの変更と未確定の変更は残す", () => {
    // Given
    let record = savedRecord(op("covered"), op("later"), op("pending"));
    record = applySendResults(
      record,
      ["covered", "later"],
      [applied(), applied()],
    ).record;
    const fetched = { tables: roundTables({ name: "取得" }) };

    // When
    const committed = commitFetched(record, fetched, ["covered"]);

    // Then
    expect(committed.base).toBe(fetched);
    expect(ids(committed)).toEqual(["later", "pending"]);
  });

  it("見つからないの印(null)でも、控えの変更を外し、控えに無い変更は残す", () => {
    // Given
    const record = savedRecord(op("covered"), op("pending"));

    // When
    const committed = commitFetched(record, null, ["covered"]);

    // Then
    expect(committed.base).toBeNull();
    expect(ids(committed)).toEqual(["pending"]);
    expect(committed.deletionSettled).toBeUndefined();
  });

  it("控えに削除の変更があれば、外した後も、削除が確定した印を残す。印は次の受け入れでも消えない", () => {
    // Given
    const record = savedRecord(roundDisabled("deleted"));

    // When
    const first = commitFetched(record, null, ["deleted"]);
    const second = commitFetched(first, null, []);

    // Then
    expect(ids(first)).toEqual([]);
    expect(first.deletionSettled).toBe(true);
    expect(second.deletionSettled).toBe(true);
  });
});

describe("applySendResults", () => {
  it("効いた変更に確定の印を付けて列に残し、全てが効いたときは取り直しを要さない", () => {
    // Given
    const record = savedRecord(op("a"), op("b"));

    // When
    const result = applySendResults(record, ["a"], [applied(["name"])]);

    // Then
    expect(result.record.items.map((item) => item.confirmedFields)).toEqual([
      ["name"],
      undefined,
    ]);
    expect(result.confirmed).toEqual([
      { eventId: "a", appliedFields: ["name"] },
    ]);
    expect(result.ineffective).toEqual([]);
    expect(result.diverged).toBe(false);
    expect(ids(record)).toEqual(["a", "b"]);
    expect(record.items[0].confirmedFields).toBeUndefined();
  });

  it("効かなかった変更は列から外し、効かなかった項目があれば確定しつつ取り直しを要する", () => {
    // Given
    const record = savedRecord(op("ineffective"), op("partial"), op("rest"));

    // When
    const result = applySendResults(
      record,
      ["ineffective", "partial"],
      [
        { applied: false, appliedFields: null, hasRejectedFields: false },
        { applied: true, appliedFields: [], hasRejectedFields: true },
      ],
    );

    // Then
    expect(ids(result.record)).toEqual(["partial", "rest"]);
    expect(result.ineffective).toEqual(["ineffective"]);
    expect(result.confirmed).toEqual([
      { eventId: "partial", appliedFields: [] },
    ]);
    expect(result.diverged).toBe(true);
    expect(result.record.deletionSettled).toBeUndefined();
  });

  it("効かなかった削除の変更(ほかで既に削除されていた)は、外した後も、削除が確定した印を残す", () => {
    // Given
    const record = savedRecord(roundDisabled("deleted"));

    // When
    const result = applySendResults(
      record,
      ["deleted"],
      [{ applied: false, appliedFields: null, hasRejectedFields: false }],
    );

    // Then
    expect(ids(result.record)).toEqual([]);
    expect(result.record.deletionSettled).toBe(true);
  });
});

describe("retireItems", () => {
  it("指定した変更を記録から外す。外す対象が無ければ同じ記録を返す", () => {
    // Given
    const record = savedRecord(op("a"), op("b"), op("c"));

    // When
    const retired = retireItems(record, ["a", "c"]);
    const unchanged = retireItems(record, []);

    // Then
    expect(ids(retired)).toEqual(["b"]);
    expect(unchanged).toBe(record);
  });
});

describe("outboxOf・hasUnsent", () => {
  it("送る候補は確定していない変更だけで、列の順に並ぶ。未送信があるかも同じ規則で決める", () => {
    // Given
    const confirmedOnly = applySendResults(
      savedRecord(op("confirmed")),
      ["confirmed"],
      [applied()],
    ).record;
    const withPending = appendPending(confirmedOnly, [
      op("first"),
      op("second"),
    ]);

    // When
    const outbox = outboxOf(withPending);

    // Then
    expect(outbox.map((item) => item.eventId)).toEqual(["first", "second"]);
    expect(hasUnsent(withPending)).toBe(true);
    expect(hasUnsent(confirmedOnly)).toBe(false);
    expect(hasUnsent(EMPTY_RECORD)).toBe(false);
  });
});
