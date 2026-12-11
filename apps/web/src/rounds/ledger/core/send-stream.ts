import type { OutboxItem } from "./record";
import { nextBatch } from "./send-batch";
import { decideSyncResult, type SyncFailure } from "./send-failure";

// 1つのラウンドの送信の状態の移り変わり。要求は同時に1本までにし、応答か待機が終わるまで後続を送らない(変更の順を保つ)。
// 別のラウンドは待たない。待機の時間は所有者が時計で数え、待機が終わったかは、待っている要求が同じかで判定する。

// 応答待ちか、送り直しの待機中の要求。
export type Flight = {
  readonly entries: readonly OutboxItem[];
  // 次に行う試行の番号(初回は0)。
  readonly attempt: number;
  // 送り直しの待機中か。偽なら応答待ち。
  readonly waiting: boolean;
};

export type SendStream = {
  readonly flight: Flight | null;
  // 拒否されたまとまりを切り分け、1件ずつ送り直す変更。
  readonly solo: ReadonlySet<string>;
};

export const IDLE_STREAM: SendStream = { flight: null, solo: new Set() };

function without(
  ids: ReadonlySet<string>,
  removed: readonly OutboxItem[],
): Set<string> {
  const next = new Set(ids);
  for (const { eventId } of removed) next.delete(eventId);
  return next;
}

// 次に始める要求。応答待ちか送り直しの待機中なら、始めない(null)。要求が無ければ、未確定の変更の列から次の組を作る。
export function launchNext(
  stream: SendStream,
  outbox: readonly OutboxItem[],
): { stream: SendStream; flight: Flight } | null {
  const { flight, solo } = stream;
  if (flight) return null;
  const entries = nextBatch(outbox, solo);
  if (entries.length === 0) return null;
  const sent = { entries, attempt: 0, waiting: false };
  return { stream: { solo, flight: sent }, flight: sent };
}

// 送り直しの待機を終え、同じ要求を送り直す(試行の番号は進めない)。待機中でなければnull。
// 所有者は、待機の時間が過ぎたとき(待ち始めた要求が今も待っているときだけ)と、通信の復帰で呼ぶ。
export function resendWaiting(
  stream: SendStream,
): { stream: SendStream; flight: Flight } | null {
  const { flight, solo } = stream;
  if (!flight?.waiting) return null;
  const sent = { ...flight, waiting: false };
  return { stream: { solo, flight: sent }, flight: sent };
}

// 要求が成功した。切り分けた印を外し、次の要求を始められる状態にする。
export function settleSucceeded(
  stream: SendStream,
  flight: Flight,
): SendStream {
  return { flight: null, solo: without(stream.solo, flight.entries) };
}

// 要求が失敗した後の状態と、所有者が行うこと。
// retryは`delayMs`の後に送り直しを試みる(所有者が時計で待つ)。discardは`eventIds`を記録と保存から外す。isolateは何もせず次を始める。
export function settleFailed(
  stream: SendStream,
  flight: Flight,
  failure: SyncFailure,
): {
  stream: SendStream;
  next:
    | { type: "retry"; delayMs: number }
    | { type: "discard"; eventIds: string[] }
    | { type: "isolate" };
} {
  const { solo } = stream;
  const decision = decideSyncResult(
    failure,
    flight.attempt,
    flight.entries.length,
  );
  switch (decision.type) {
    case "retry": {
      const waiting = {
        ...flight,
        attempt: flight.attempt + 1,
        waiting: true,
      };
      return { stream: { solo, flight: waiting }, next: decision };
    }
    case "isolate": {
      const isolated = new Set(solo);
      for (const { eventId } of flight.entries) isolated.add(eventId);
      return { stream: { flight: null, solo: isolated }, next: decision };
    }
    case "discard":
      return {
        stream: { flight: null, solo: without(solo, flight.entries) },
        next: {
          type: "discard",
          eventIds: flight.entries.map((entry) => entry.eventId),
        },
      };
  }
}
