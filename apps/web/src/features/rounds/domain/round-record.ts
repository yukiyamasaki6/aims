import type { RecordBase, RoundBaseRecord } from "./round-base";
import type { AppliedOperation } from "./round-op-apply";
import type { OutboxItem } from "./send-queue";
import type { SyncOperation } from "./sync-events";

// 1つのラウンドの端末の記録。ベースと操作の列のうち、画面が読む部分を、変更しない値と関数にしたもの。
// 送信の状態(送信中、リトライ待機)は持たない(送る側が持つ)。
type RecordItem = {
  readonly eventId: string;
  readonly operation: SyncOperation;
  // 確定の印。未確定ならundefined、全項目が効いたならnull、項目に分ける操作で一部だけ効いたなら効いた項目。
  readonly confirmedFields?: string[] | null;
};

export type RoundRecord = {
  readonly base: RecordBase | undefined;
  readonly items: readonly RecordItem[];
};

// 保存先の1行。保存先の型に依存しないよう、同じ形をここで宣言する。
type StoredRow = {
  eventId: string;
  confirmedFields?: string[] | null;
  operation: SyncOperation;
};

// 保存先の1つの列の組。保存先はサーバーに無いことの印(null)を持たない。
type StoredGroup = {
  base: RoundBaseRecord | undefined;
  entries: readonly StoredRow[];
};

// 1つの列の、ベースと操作。
export type RecordSnapshot = {
  base: RecordBase | undefined;
  operations: readonly AppliedOperation[];
};

// 送信の結果(操作ごと)。
export type RecordSendResult = {
  applied: boolean;
  appliedFields: string[] | null;
  hasRejectedFields: boolean;
};

export const EMPTY_RECORD: RoundRecord = { base: undefined, items: [] };

function isConfirmed(item: RecordItem): boolean {
  return item.confirmedFields !== undefined;
}

export function appendPending(
  record: RoundRecord,
  operation: SyncOperation,
): RoundRecord {
  const item: RecordItem = { eventId: operation.eventId, operation };
  return { ...record, items: [...record.items, item] };
}

// 起動時の読み込みで読んだ保存の組から、記録を作る。
export function recordOfStored(group: StoredGroup): RoundRecord {
  return {
    base: group.base,
    items: group.entries.map((row) => ({
      eventId: row.eventId,
      operation: row.operation,
      confirmedFields: row.confirmedFields,
    })),
  };
}

// 確定済みの操作のイベントID。取得を始める前に控え、その取得の結果をベースにするときに外す(`commitFetched`)。
export function confirmedEventIds(
  items: readonly { eventId: string; confirmedFields?: string[] | null }[],
): string[] {
  return items
    .filter((item) => item.confirmedFields !== undefined)
    .map((item) => item.eventId);
}

// 取得したベースで、記録のベースを置き換える(新旧は比べない)。`covered`(取得を始める前に確定していた操作)を外す。
export function commitFetched(
  record: RoundRecord,
  base: RecordBase,
  covered: readonly string[],
): RoundRecord {
  return {
    base,
    items: record.items.filter((item) => !covered.includes(item.eventId)),
  };
}

// 送信が成功した結果を記録へ書く。効かなかった操作は列から外す。
// `diverged`は、効かなかった操作または項目があったか。
export function applySendResults(
  record: RoundRecord,
  eventIds: readonly string[],
  results: readonly RecordSendResult[],
): { record: RoundRecord; diverged: boolean; ineffective: string[] } {
  let diverged = false;
  const ineffective: string[] = [];
  const confirmed = new Map<string, RecordSendResult>();
  eventIds.forEach((eventId, index) => {
    const result = results[index];
    if (!result.applied || result.hasRejectedFields) diverged = true;
    if (result.applied) confirmed.set(eventId, result);
    else ineffective.push(eventId);
  });
  const items = record.items.map((item) => {
    const result = confirmed.get(item.eventId);
    if (!result) return item;
    return { ...item, confirmedFields: result.appliedFields };
  });
  return {
    record: retireItems({ ...record, items }, ineffective),
    diverged,
    ineffective,
  };
}

// 記録から外す。
export function retireItems(
  record: RoundRecord,
  eventIds: readonly string[],
): RoundRecord {
  if (eventIds.length === 0) return record;
  return {
    ...record,
    items: record.items.filter((item) => !eventIds.includes(item.eventId)),
  };
}

// 送る候補になる、確定していない操作(列の順)。確定済みの操作は他の操作を止めないため含めない。
export function outboxOf(record: RoundRecord): OutboxItem[] {
  return record.items
    .filter((item) => !isConfirmed(item))
    .map((item) => ({ eventId: item.eventId, operation: item.operation }));
}

// 画面が適用に使う操作。保存の完了前の操作を含む全項目。
export function operationsOf(record: RoundRecord): AppliedOperation[] {
  return record.items.map((item) => ({
    operation: item.operation,
    confirmedFields: item.confirmedFields,
  }));
}

// 2つの画面用の操作の列が、同じ操作を同じ順に、同じ確定の項目で並べているか。
// 操作と確定の項目は参照で比べる(記録の集約は、確定で操作の参照を変えない)。
export function sameRecordedOperations(
  a: readonly AppliedOperation[],
  b: readonly AppliedOperation[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].operation !== b[i].operation) return false;
    if (a[i].confirmedFields !== b[i].confirmedFields) return false;
  }
  return true;
}
