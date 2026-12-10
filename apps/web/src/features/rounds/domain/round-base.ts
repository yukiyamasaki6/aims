import type { RoundTables } from "./round-tables";

// 取得して端末に持つ、ラウンドのベース(サーバーの写し)。
export type RoundBaseRecord = {
  tables: RoundTables;
};

// 記録のベース。nullは、サーバーに無い(削除された)ことの印。
export type RecordBase = RoundBaseRecord | null;
