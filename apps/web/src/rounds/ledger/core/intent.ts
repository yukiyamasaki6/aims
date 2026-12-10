import {
  applyOperation,
  type RoundState,
  type RoundTables,
  reopeningRequired,
  type ScoringTargetFace,
  type SyncOperation,
  selectRoundState,
  statusOperation,
} from "../../rules";
import { appendPending, type RoundRecord } from "./record";

// 意図の戻り。適用後の状態と、状態が変わったか。
export type Applied = { state: RoundState; effective: boolean };

// 値と並びを比べる。
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameValue(item, b[index]))
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => sameValue(left[key], right[key]));
}

// 意図の1回の呼出しで、変更を記録へ足す。
// 完了のラウンドの距離か矢を変える変更には、入力中へ戻す変更を続けて足す。判定は足す前の表で行う(足した後の表では、変化が無いと判定してしまうため)。
// 2つの変更は戻りの`operations`にまとめて返し、所有者が端末の保存へ1つのまとまりで書く。片方だけが端末に残らないためである。
// `tables`は、今の記録と`faces`から導いた表(`deriveRound`の戻り)である。戻りの`tables`は、足した後の記録から導いた表と同じになる。
// IDは、入力中へ戻す変更が要るときだけ払い出す。
export function appendIntent(
  current: { roundId: string; record: RoundRecord; tables: RoundTables },
  operation: SyncOperation,
  faces: ScoringTargetFace[],
  newId: () => string,
): {
  record: RoundRecord;
  tables: RoundTables;
  operations: SyncOperation[];
  applied: Applied;
} {
  const { roundId, record, tables } = current;
  const operations = reopeningRequired(tables, operation, faces)
    ? [operation, statusOperation(roundId, "in_progress", newId())]
    : [operation];
  const next = operations.reduce(
    (table, added) =>
      applyOperation(
        table,
        { operation: added, confirmedFields: undefined },
        faces,
      ),
    tables,
  );
  const state = selectRoundState(next);
  return {
    record: appendPending(record, operations),
    tables: next,
    operations,
    applied: {
      state,
      effective: !sameValue(selectRoundState(tables), state),
    },
  };
}
