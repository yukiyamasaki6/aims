import type { RoundTables } from "./round-tables";

// 取得して端末に持つ、ラウンドのベース(サーバーの写し)。
export type RoundBaseRecord = {
  tables: RoundTables;
};

// 記録のベース。nullは、サーバーに無い(削除された)ことの印。
export type RecordBase = RoundBaseRecord | null;

// 1回の取得の結果の中で、問い合わせの間に状態が変わって同じIDが重なったときは、revisionが大きい行を使い、同じなら先の行を使う。
export function newestById<T extends { id: string; revision: number }>(
  rows: readonly T[],
): T[] {
  const merged = new Map<string, T>();
  for (const row of rows) {
    const current = merged.get(row.id);
    if (!current || row.revision > current.revision) merged.set(row.id, row);
  }
  return [...merged.values()];
}
