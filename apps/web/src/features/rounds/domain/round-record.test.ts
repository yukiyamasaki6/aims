import { describe, expect, it } from "vitest";
import { roundBase, roundUpdated } from "./round-op-test-helpers";
import {
  appendPending,
  applySendResults,
  commitFetched,
  confirmedEventIds,
  EMPTY_RECORD,
  markPersisted,
  mergeStored,
  operationsOf,
  outboxOf,
  type RoundRecord,
  retireItems,
  sameRecordedOperations,
} from "./round-record";
import type { SyncOperation } from "./sync-events";

// 公開の契約(保存の組の合流)の引数から、保存の組の型を得る。
type StoredGroup = Parameters<typeof mergeStored>[1];

// 記録の集約の規則(値の入出力)が検証対象で、操作の中身は問わないため、名前だけの更新を使う。
function op(id: string): SyncOperation {
  return roundUpdated({ eventId: id, changes: { name: id } });
}

type StoredRow = StoredGroup["entries"][number];

function row(
  operation: SyncOperation,
  extra: Partial<StoredRow> = {},
): StoredRow {
  return { eventId: operation.eventId, operation, ...extra };
}

function baseNamed(name: string) {
  return roundBase({ name });
}

function group(entries: StoredRow[], baseName?: string): StoredGroup {
  return { base: baseName ? baseNamed(baseName) : undefined, entries };
}

// 保存が終わった操作を持つ記録を、追記と保存の完了で作る。
function savedRecord(...operations: SyncOperation[]): RoundRecord {
  return operations.reduce(
    (record, operation) =>
      markPersisted(appendPending(record, operation), operation.eventId),
    EMPTY_RECORD,
  );
}

const ids = (record: RoundRecord) => record.items.map((item) => item.eventId);

describe("appendPending と markPersisted", () => {
  it("追記は未保存の項目を足し、保存の完了で保存済みにする", () => {
    // Given
    const a = op("a");
    const appended = appendPending(EMPTY_RECORD, a);

    // When
    const persisted = markPersisted(appended, "a");

    // Then
    expect(appended.items).toEqual([
      { eventId: "a", operation: a, saved: false },
    ]);
    expect(persisted.items).toEqual([
      { eventId: "a", operation: a, saved: true },
    ]);
  });
});

describe("sameRecordedOperations", () => {
  it("同じ操作を同じ順に、同じ確定の項目で並べているときだけ真になる。長さ、順、操作の参照、確定の項目の参照が違えば偽になる", () => {
    // Given
    const [a, b] = [op("a"), op("b")];
    const base = savedRecord(a, b);
    const reversed = operationsOf(savedRecord(b, a));
    const confirmed = (fields: string[] | null) =>
      operationsOf(applySendResults(base, ["a"], [applied(5, fields)]).record);
    const confirmedNull = confirmed(null);
    const confirmedFields1 = confirmed(["name"]);
    const confirmedFields2 = confirmed(["name"]);

    // When
    const results = [
      [operationsOf(base), operationsOf(base)],
      [[], []],
      [operationsOf(base), operationsOf(savedRecord(a))],
      [operationsOf(base), reversed],
      [operationsOf(base), operationsOf(savedRecord(op("a"), b))],
      [operationsOf(base), confirmedNull],
      [confirmedNull, confirmedFields1],
      [confirmedFields1, confirmedFields2],
      [confirmedFields1, confirmedFields1],
    ].map(([x, y]) => sameRecordedOperations(x, y));

    // Then
    expect(results).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("射影", () => {
  it("outboxOfは確定していない操作だけを列の順に返し、保存の有無を持つ", () => {
    // Given
    const confirmed = op("confirmed");
    const unsaved = op("unsaved");
    const saved = op("saved");
    let record = savedRecord(confirmed);
    record = applySendResults(record, ["confirmed"], [applied(1)]).record;
    record = appendPending(record, unsaved);
    record = markPersisted(appendPending(record, saved), "saved");

    // When
    const outbox = outboxOf(record);

    // Then
    expect(outbox).toEqual([
      { eventId: "unsaved", saved: false, operation: unsaved },
      { eventId: "saved", saved: true, operation: saved },
    ]);
  });

  it("operationsOfは保存の完了前を含む全ての操作を返し、確定した操作には効いた項目を付ける", () => {
    // Given
    const a = op("a");
    const b = op("b");
    let record = savedRecord(a, b);
    record = applySendResults(record, ["a"], [applied(1, ["name"])]).record;
    const unsaved = op("unsaved");
    record = appendPending(record, unsaved);

    // When
    const operations = operationsOf(record);

    // Then
    expect(operations).toEqual([
      { operation: a, confirmedFields: ["name"] },
      { operation: b, confirmedFields: undefined },
      { operation: unsaved, confirmedFields: undefined },
    ]);
  });
});

function applied(
  revision: number | null,
  appliedFields: string[] | null = null,
) {
  return { revision, applied: true, appliedFields, hasRejectedFields: false };
}

describe("mergeStored", () => {
  it("保存の行のうち記録に無い操作を前に、記録の操作を後ろに並べ、保存の完了が読み込みに映った操作を重複させない", () => {
    // Given
    const [a, b, c, d] = [op("a"), op("b"), op("c"), op("d")];
    // 読み込み中に追記したc(保存の完了前)とd(保存が読み込みに映った)。
    const record = markPersisted(
      appendPending(appendPending(EMPTY_RECORD, c), d),
      "d",
    );

    // When
    const merged = mergeStored(record, group([row(a), row(b), row(d)]));

    // Then
    expect(ids(merged)).toEqual(["a", "b", "c", "d"]);
    expect(merged.items.map((item) => item.saved)).toEqual([
      true,
      true,
      false,
      true,
    ]);
  });

  it("保存の行の確定を反映し、確定していない行は未確定のままにする", () => {
    // Given
    const [a, b] = [op("a"), op("b")];

    // When
    const merged = mergeStored(
      EMPTY_RECORD,
      group([
        row(a, { ackedRevision: 5, ackedFields: ["f"] }),
        row(b, { ackedRevision: 2 }),
        row(op("c")),
      ]),
    );

    // Then
    expect(operationsOf(merged)).toEqual([
      { operation: a, confirmedFields: ["f"] },
      { operation: b, confirmedFields: null },
      { operation: op("c"), confirmedFields: undefined },
    ]);
    expect(outboxOf(merged).map((entry) => entry.eventId)).toEqual(["c"]);
  });

  it("保存の組のベースを、記録のベースにする", () => {
    // Given
    const stored = group([], "サーバー");

    // When
    const merged = mergeStored(EMPTY_RECORD, stored);

    // Then
    expect(merged.base).toEqual(stored.base);
  });

  it("入力の記録を変更しない", () => {
    // Given
    const record = savedRecord(op("a"), op("b"));
    const snapshot = structuredClone(record);

    // When
    mergeStored(record, group([row(op("c"))], "サーバー"));

    // Then
    expect(record).toEqual(snapshot);
  });
});

describe("confirmedEventIds", () => {
  it("確定済みの項目のイベントIDだけを返し、未確定の項目は含めない", () => {
    // Given
    let record = savedRecord(op("a"), op("b"), op("c"));
    record = applySendResults(
      record,
      ["a", "c"],
      [applied(2), applied(3)],
    ).record;

    // When
    const result = confirmedEventIds(record.items);

    // Then
    expect(result).toEqual(["a", "c"]);
  });
});

describe("commitFetched", () => {
  // aとbが確定済み、cが未確定の保存済みの記録に、ベースを置く。
  function recordWithConfirmed() {
    const record = applySendResults(
      savedRecord(op("a"), op("b"), op("c")),
      ["a", "b"],
      [applied(2), applied(5)],
    ).record;
    return { ...record, base: baseNamed("端末の写し") };
  }

  it("届いたベースに置き換える。控えの項目だけを外し、控えに無い確定済みの項目と未確定の項目は残す", () => {
    // Given
    const record = recordWithConfirmed();
    const fetched = baseNamed("サーバー");

    // When
    const none = commitFetched(record, fetched, []);
    const some = commitFetched(record, fetched, ["a"]);
    const all = commitFetched(record, fetched, ["a", "b", "c"]);

    // Then
    expect(none.base).toBe(fetched);
    expect(ids(none)).toEqual(["a", "b", "c"]);
    expect(some.base).toBe(fetched);
    expect(ids(some)).toEqual(["b", "c"]);
    expect(ids(all)).toEqual([]);
  });

  it("控えの項目は、サーバーの内容に重ねる操作に現れず、控えに無い項目は現れる", () => {
    // Given
    const record = recordWithConfirmed();

    // When
    const committed = commitFetched(record, baseNamed("サーバー"), ["a"]);

    // Then
    expect(operationsOf(committed).map((o) => o.operation.eventId)).toEqual([
      "b",
      "c",
    ]);
  });

  it("削除の印(null)では、ベースが削除の印になり、控えの項目を外し、控えに無い項目は残す", () => {
    // Given
    const record = recordWithConfirmed();

    // When
    const committed = commitFetched(record, null, ["a"]);

    // Then
    expect(committed.base).toBeNull();
    expect(ids(committed)).toEqual(["b", "c"]);
  });

  it("入力の記録を変更しない", () => {
    // Given
    const record = recordWithConfirmed();
    const snapshot = structuredClone(record);

    // When
    commitFetched(record, baseNamed("サーバー"), ["a"]);

    // Then
    expect(record).toEqual(snapshot);
  });
});

describe("applySendResults", () => {
  it("確定した結果を操作に書き、操作は列に残す。全項目が効いたときは再取得を要さない", () => {
    // Given
    const record = savedRecord(op("a"));

    // When
    const result = applySendResults(record, ["a"], [applied(4)]);

    // Then
    expect(result.diverged).toBe(false);
    expect(result.ineffective).toEqual([]);
    expect(result.record.items[0]).toMatchObject({
      ackedRevision: 4,
      confirmedFields: null,
    });
  });

  it("revisionがnullで確定した結果は0として確定させる", () => {
    // Given
    const record = savedRecord(op("a"));

    // When
    const result = applySendResults(record, ["a"], [applied(null)]);

    // Then
    expect(result.record.items[0].ackedRevision).toBe(0);
  });

  it("効かなかった操作は列から外し、効かなかった項目があれば確定しつつdivergedにする", () => {
    // Given
    const record = savedRecord(op("a"), op("b"), op("c"));
    const rejectedPart = {
      ...applied(5, ["name"]),
      hasRejectedFields: true,
    };

    // When
    const result = applySendResults(
      record,
      ["a", "b", "c"],
      [
        {
          revision: 1,
          applied: false,
          appliedFields: null,
          hasRejectedFields: false,
        },
        rejectedPart,
        applied(6),
      ],
    );

    // Then
    expect(result.diverged).toBe(true);
    expect(result.ineffective).toEqual(["a"]);
    expect(ids(result.record)).toEqual(["b", "c"]);
    expect(result.record.items[0]).toMatchObject({
      ackedRevision: 5,
      confirmedFields: ["name"],
    });
  });

  it("入力の記録を変更しない", () => {
    // Given
    const record = savedRecord(op("a"));
    const snapshot = structuredClone(record);

    // When
    applySendResults(record, ["a"], [applied(1)]);

    // Then
    expect(record).toEqual(snapshot);
  });
});

describe("retireItems", () => {
  it("指定した操作を記録から外す。外す対象が無ければ記録を変えない", () => {
    // Given
    const record = savedRecord(op("a"), op("b"));

    // When
    const retired = retireItems(record, ["a"]);
    const unchanged = retireItems(record, []);

    // Then
    expect(ids(retired)).toEqual(["b"]);
    expect(unchanged).toBe(record);
  });
});
