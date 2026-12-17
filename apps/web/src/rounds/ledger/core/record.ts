import type { AppliedOperation, RoundTables, SyncOperation } from "../../rules";

// 1つのラウンドの端末の記録(サーバーの写しと、変更の列)を、変更しない値と関数にしたもの。
// 送信の状態(応答待ち、再送の待機)は持たない(所有者が送信の列ごとに持つ)。

// 取得して端末に持つ、ラウンドの写し(`bases`の行の`base`)。形を変えるときは、保存の形の版の規則の表(`ledger/browser-record-storage.ts`の`RECORD_SHAPE_HISTORY`)に段を足し、写し(`bases`)の扱いを決める。
export type RoundBase = {
  tables: RoundTables;
};

// 記録の写し。nullは、サーバーに無い(見つからない)と受け入れたことの印。印は保存しない。
export type RecordBase = RoundBase | null;

type RecordItem = {
  readonly eventId: string;
  readonly operation: SyncOperation;
  // 確定の印。未確定ならundefined。確定済みなら、項目に分ける更新は効いた項目、矢の記録は点数と射手の番号、それ以外の変更はnull。
  readonly confirmedFields?: string[] | null;
};

export type RoundRecord = {
  readonly base: RecordBase | undefined;
  readonly items: readonly RecordItem[];
  // 削除の変更がサーバーで確定し(効いたか、既に削除されていて効かなかった)、記録から外れた印。印は保存しない(写しのnullと同じく、メモリだけに持つ)。
  readonly deletionSettled?: true;
};

// 保存の1行のうち、記録が読む部分。保存の形(`ops`の行)に依らないよう、同じ形をここで宣言する。
type StoredRow = {
  readonly eventId: string;
  readonly operation: SyncOperation;
  readonly confirmedFields?: string[] | null;
};

// 保存の1つのラウンドの組。保存は、サーバーに無いことの印(null)を持たない。
export type StoredGroup = {
  readonly base: RoundBase | undefined;
  readonly entries: readonly StoredRow[];
};

// 送る候補の変更。
export type OutboxItem = {
  readonly eventId: string;
  readonly operation: SyncOperation;
};

// 送信の結果(変更ごと)。`applied`は効いたか、`appliedFields`は効いた項目、`hasRejectedFields`は効かなかった項目があるか。
export type RecordSendResult = {
  applied: boolean;
  appliedFields: string[] | null;
  hasRejectedFields: boolean;
};

export const EMPTY_RECORD: RoundRecord = { base: undefined, items: [] };

function isConfirmed(item: { confirmedFields?: string[] | null }): boolean {
  return item.confirmedFields !== undefined;
}

// 変更を、未確定の項目として列の後ろへ足す。
// 1つの意図が作る変更(完了のラウンドの編集と、入力中へ戻す変更)は、1回で足す。保存も1つのまとまりにするためである。
export function appendPending(
  record: RoundRecord,
  operations: readonly SyncOperation[],
): RoundRecord {
  const added = operations.map((operation) => ({
    eventId: operation.eventId,
    operation,
  }));
  return { ...record, items: [...record.items, ...added] };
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

// 確定済みの変更のイベントID。取得を始める前に控え、その取得の結果を受け入れるときに外す(`commitFetched`)。
export function confirmedEventIds(
  items: readonly { eventId: string; confirmedFields?: string[] | null }[],
): string[] {
  return items.filter(isConfirmed).map((item) => item.eventId);
}

// 取得した写しで、記録の写しを置き換える(新旧は比べず、届いた順に受け入れる)。
// `covered`(取得を始める前に確定していた変更)は、取得した写しが既に含むので外す。控えに無い変更は残す。
export function commitFetched(
  record: RoundRecord,
  base: RecordBase,
  covered: readonly string[],
): RoundRecord {
  const coveredIds = new Set(covered);
  const settled =
    record.deletionSettled === true ||
    record.items.some(
      (item) =>
        coveredIds.has(item.eventId) &&
        item.operation.type === "round.disabled",
    );
  return {
    base,
    items: record.items.filter((item) => !coveredIds.has(item.eventId)),
    ...(settled ? { deletionSettled: true } : {}),
  };
}

// 記録から外す。拒否された変更、効かなかった変更、作成の拒否で使う。
export function retireItems(
  record: RoundRecord,
  eventIds: readonly string[],
): RoundRecord {
  const retired = new Set(eventIds);
  return {
    ...record,
    items: record.items.filter((item) => !retired.has(item.eventId)),
  };
}

// 送信が成功した結果を記録へ書く。効いた変更には確定の印を付けて列に残し、効かなかった変更は列から外す。
// 効かなかった削除の変更(サーバーで既に削除されていた)を外すときは、削除が確定した印を立てる(この端末で削除したラウンドのまま、再び出さない)。
// 戻りの`confirmed`と`ineffective`は、所有者が同じ順で保存へ書く(確定の印と除去)。
// `diverged`は、効かなかった変更か項目があったか(あれば、所有者がラウンドを取り直す)。
export function applySendResults(
  record: RoundRecord,
  eventIds: readonly string[],
  results: readonly RecordSendResult[],
): {
  record: RoundRecord;
  diverged: boolean;
  confirmed: { eventId: string; appliedFields: string[] | null }[];
  ineffective: string[];
} {
  const confirmed = new Map<string, string[] | null>();
  const ineffective: string[] = [];
  let diverged = false;
  eventIds.forEach((eventId, index) => {
    const result = results[index];
    if (!result.applied || result.hasRejectedFields) diverged = true;
    if (result.applied) confirmed.set(eventId, result.appliedFields);
    else ineffective.push(eventId);
  });
  const items = record.items.map((item) =>
    confirmed.has(item.eventId)
      ? { ...item, confirmedFields: confirmed.get(item.eventId) }
      : item,
  );
  const settlesDeletion = record.items.some(
    (item) =>
      ineffective.includes(item.eventId) &&
      item.operation.type === "round.disabled",
  );
  const retired = retireItems({ ...record, items }, ineffective);
  return {
    record: settlesDeletion ? { ...retired, deletionSettled: true } : retired,
    diverged,
    confirmed: [...confirmed].map(([eventId, appliedFields]) => ({
      eventId,
      appliedFields,
    })),
    ineffective,
  };
}

// 送る候補になる、確定していない変更(列の順)。確定済みの変更は、ほかの変更を止めないため含めない。
export function outboxOf(record: RoundRecord): OutboxItem[] {
  return record.items
    .filter((item) => !isConfirmed(item))
    .map((item) => ({ eventId: item.eventId, operation: item.operation }));
}

// このタブの記録に、未送信(未確定)の変更があるか。
export function hasUnsent(record: RoundRecord): boolean {
  return record.items.some((item) => !isConfirmed(item));
}

// 状態を求めるときに重ねる変更。保存の完了前の変更を含む全ての項目。
export function operationsOf(record: RoundRecord): AppliedOperation[] {
  return record.items.map((item) => ({
    operation: item.operation,
    confirmedFields: item.confirmedFields,
  }));
}

// 記録にラウンドの削除の変更があるか。確定の有無に依らない。一覧と表示と取得が、同じ規則で判定する。
export function hasDeletion(record: RoundRecord): boolean {
  return record.items.some((item) => item.operation.type === "round.disabled");
}

// この端末で削除したか。削除の変更があるか、それが確定して記録から外れた印がある。
// 写しがnullでも、削除していないラウンド(所有者から外れたが読める、など)は含まない。
export function isDeletedHere(record: RoundRecord): boolean {
  return record.deletionSettled === true || hasDeletion(record);
}

// サーバーにまだ無いか。写しが無く(`undefined`)、未確定の作成の変更があるときだけである。
// 写しがあれば、サーバーにある(別のタブが取得した写しを、作成の確定の前に保存へ残すことがある)ので、作成が未確定でも取得する。
// 変更も写しも無い記録(端末に一度も無いID)は、サーバーに無いと判断しない。
export function isUnknownToServer(record: RoundRecord): boolean {
  if (record.base !== undefined) return false;
  return record.items.some(
    (item) => item.operation.type === "round.created" && !isConfirmed(item),
  );
}
