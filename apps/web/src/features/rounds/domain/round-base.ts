import type { RoundTables } from "./round-tables";

// 取得して端末に持つ、ラウンドのベース(サーバーの写し)。
export type RoundBaseRecord = {
  tables: RoundTables;
};

// 記録のベース。nullは、サーバーに無い(削除された)ことの印。
export type RecordBase = RoundBaseRecord | null;

// 1回の取得の結果の中で、同じIDが重なったときは先の行を使う。どちらが新しいかは比べない(docs/features/rounds/sync/design.mdの「制約」)。
export function firstById<T extends { id: string }>(rows: readonly T[]): T[] {
  const merged = new Map<string, T>();
  for (const row of rows) {
    if (!merged.has(row.id)) merged.set(row.id, row);
  }
  return [...merged.values()];
}
