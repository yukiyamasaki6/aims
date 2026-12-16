import type { SyncOperation } from "../../rules";
import type { OutboxItem } from "./record";

// 送信の組。ラウンドの未確定の変更を、列の順に1要求ずつ送る。1つの要求に入れる変更をここで決める。

export type ShotOperation = Extract<
  SyncOperation,
  { type: "shot.recorded" | "shot.cleared" }
>;

// 矢の変更か。矢の記録と消去だけが、まとめて1つの要求で送れる。
export function isShotOperation(
  operation: SyncOperation,
): operation is ShotOperation {
  return (
    operation.type === "shot.recorded" || operation.type === "shot.cleared"
  );
}

// 1回の要求に入れる同じ距離の矢の上限。サーバーの上限と同じ。
const SHOT_BATCH_LIMIT = 100;

// 1つの要求にまとめられる変更の組。矢の記録と消去だけが、距離ごと、種類ごとにまとまる。それ以外は1件ずつ送る。
function batchKeyOf(operation: SyncOperation): string | null {
  return isShotOperation(operation)
    ? `${operation.type}:${operation.distanceId}`
    : null;
}

// 次に送る要求に入れる変更。列の先頭の変更と、それに続く同じ組の変更を、上限までまとめる。
// `solo`(拒否されたまとまりを切り分けた変更)は、単独の要求にする。
// 切り分けた変更は、列の先頭に連続して残る(新しい変更は後ろに足され、切り分けは先頭のまとまりに限る)ので、先頭が`solo`でなければ、後続に`solo`は無い。
export function nextBatch(
  outbox: readonly OutboxItem[],
  solo: ReadonlySet<string>,
): OutboxItem[] {
  const [first, ...rest] = outbox;
  if (!first) return [];
  const key = batchKeyOf(first.operation);
  if (key === null || solo.has(first.eventId)) return [first];
  const batch = [first];
  for (const item of rest) {
    if (batch.length >= SHOT_BATCH_LIMIT) break;
    if (batchKeyOf(item.operation) !== key) break;
    batch.push(item);
  }
  return batch;
}
