import type { OutboxItem } from "./record";
import { nextBatch } from "./send-batch";
import { decideSyncResult, type SyncFailure } from "./send-failure";

// 1つのラウンドの送信の状態の移り変わり。要求は同時に1本までにし、応答か待機が終わるまで後続を送らない(変更の順を保つ)。
// 別のラウンドは待たない。時刻は所有者が時計から渡す。

// 応答待ちか、送り直しの待機中の要求。
export type Flight = {
  readonly entries: readonly OutboxItem[];
  // 次に行う試行の番号(初回は0)。
  readonly attempt: number;
  // 送り直しの待機中なら、送り直してよい時刻。応答待ちならnull。
  readonly notBefore: number | null;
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

// 次に始める要求。応答待ちか、待機時刻の前なら、始めない(null)。
// 待機の後は同じ要求を送り直し、要求が無ければ、未確定の変更の列から次の組を作る。
export function launchNext(
  stream: SendStream,
  outbox: readonly OutboxItem[],
  now: number,
): { stream: SendStream; flight: Flight } | null {
  const { flight, solo } = stream;
  if (flight) {
    if (flight.notBefore === null || flight.notBefore > now) return null;
    const sent = { ...flight, notBefore: null };
    return { stream: { solo, flight: sent }, flight: sent };
  }
  const entries = nextBatch(outbox, solo);
  if (entries.length === 0) return null;
  const sent = { entries, attempt: 0, notBefore: null };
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
  now: number,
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
        notBefore: now + decision.delayMs,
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

// 通信の復帰。送り直しの待機中の要求を、待たずに送れるようにする(試行の番号は進めない)。
export function resumeWaiting(stream: SendStream, now: number): SendStream {
  const { flight } = stream;
  if (!flight || flight.notBefore === null) return stream;
  return { ...stream, flight: { ...flight, notBefore: now } };
}
