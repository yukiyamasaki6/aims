import type { SyncOperation } from "./sync-events";

// 1つのラウンドの送信の規則。ラウンドの未確定の操作を、列の順に1要求ずつ送る。

// 送る候補の操作。
export type OutboxItem = {
  readonly eventId: string;
  readonly operation: SyncOperation;
};

// 送信の結果に対して、次に行うこと。
// retryは待機時間の後に同じ要求を再試行し、discardは操作を破棄し、isolateは単独の要求へ切り分ける。
export type SyncResultDecision =
  | { type: "retry"; delayMs: number }
  | { type: "discard" }
  | { type: "isolate" };

// 1回の要求に入れる同じ距離の矢の上限。サーバーの上限と同じ。
const SHOT_BATCH_LIMIT = 100;

// 1つの要求にまとめられる操作の組。矢の記録と消去だけが、距離ごと、種類ごとにまとまる。それ以外は1件ずつ送る。
function batchKeyOf(operation: SyncOperation): string | null {
  switch (operation.type) {
    case "shot.recorded":
    case "shot.cleared":
      return `${operation.type}:${operation.distanceId}`;
    default:
      return null;
  }
}

// 次に送る要求に入れる操作。列の先頭の操作と、それに続く同じ組の操作を、上限までまとめる。
// `solo`(拒否されたまとまりを切り分けた操作)は、単独の要求にする。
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
    if (solo.has(item.eventId) || batchKeyOf(item.operation) !== key) break;
    batch.push(item);
  }
  return batch;
}
