import type { SessionReader } from "@/features/auth";
import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import { matchRecordUser } from "../domain/record-user";
import { outboxOf } from "../domain/round-record";
import { nextBatch, type OutboxItem } from "../domain/send-queue";
import { roundIdOfStream } from "../domain/sync-events";
import { decideSyncResult } from "../domain/sync-failure";
import type { OperationSending, SendReport } from "./operation-sending";
import type { RoundBaseRefreshing } from "./round-base-refreshing";
import type { RoundRecordHub } from "./round-record-hub";

export type OpSender = ReturnType<typeof createOpSender>;

// 応答待ちか再送の待機中の要求。
type Flight = {
  readonly entries: readonly OutboxItem[];
  // 次に行う試行の番号(初回は0)。
  readonly attempt: number;
  // 再送の待機中なら、再送してよい時刻。応答待ちならnull。
  readonly notBefore: number | null;
};

// 1つの列(ラウンド)の送信の状態。要求は同時に1本までにする。
type StreamState = {
  readonly flight: Flight | null;
  // 拒否されたまとまりを切り分け、1件ずつ送り直す操作。
  readonly solo: ReadonlySet<string>;
};

const IDLE: StreamState = { flight: null, solo: new Set() };

// 送れなかったときと、送信が例外を投げたときは、再試行する失敗にする。
const RETRY: SendReport = { ok: false, failure: {} };

function without(
  ids: ReadonlySet<string>,
  removed: readonly string[],
): Set<string> {
  const next = new Set(ids);
  for (const id of removed) next.delete(id);
  return next;
}

// 操作の列の送信器。ラウンドごとに、未確定の操作を列の順に1要求ずつ送る。別のラウンドは待たない。
// 認可・契約で拒否された操作は破棄し、それ以外の失敗は待機時間を伸ばしながら再試行する。効かなかった操作か項目があれば、そのラウンドを1回取り直す。
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 可変の状態を閉じ込めるファクトリで、内側の関数は個々に上限内である。外へ分けると状態を引数で渡すかクラスへ書き換えることになり、責務は分かれず追いにくくなる。
export function createOpSender(deps: {
  hub: Pick<
    RoundRecordHub,
    "streams" | "record" | "userId" | "subscribe" | "discard"
  >;
  sending: Pick<OperationSending, "send">;
  refreshing: Pick<RoundBaseRefreshing, "refreshRound">;
  sessionReader: Pick<SessionReader, "readSession">;
  clock: Clock;
  connectivity: Connectivity;
}) {
  const { hub, sending, refreshing, sessionReader, clock, connectivity } = deps;
  const states = new Map<string, StreamState>();

  const stateOf = (streamId: string) => states.get(streamId) ?? IDLE;

  async function attempt(
    streamId: string,
    entries: readonly OutboxItem[],
  ): Promise<SendReport> {
    const reading = await sessionReader.readSession();
    if (reading.status !== "authenticated") return RETRY;
    // 列の利用者と違うときは送らない(別の利用者の認証で送らないため)。
    if (matchRecordUser(hub.userId(), reading.userId) === "other") return RETRY;
    try {
      return await sending.send(streamId, entries);
    } catch {
      return RETRY;
    }
  }

  function settle(streamId: string, flight: Flight, report: SendReport) {
    const { solo } = stateOf(streamId);
    const eventIds = flight.entries.map((entry) => entry.eventId);
    if (report.ok) {
      states.set(streamId, { flight: null, solo: without(solo, eventIds) });
      if (report.diverged) {
        void refreshing.refreshRound(roundIdOfStream(streamId));
      }
      pump(streamId);
      return;
    }
    const decision = decideSyncResult(
      report.failure,
      flight.attempt,
      eventIds.length,
    );
    switch (decision.type) {
      case "retry":
        states.set(streamId, {
          solo,
          flight: {
            ...flight,
            attempt: flight.attempt + 1,
            notBefore: clock.now() + decision.delayMs,
          },
        });
        clock.after(decision.delayMs, () => pump(streamId));
        return;
      case "isolate":
        states.set(streamId, {
          flight: null,
          solo: new Set([...solo, ...eventIds]),
        });
        break;
      case "discard":
        states.set(streamId, { flight: null, solo: without(solo, eventIds) });
        void hub.discard(streamId, eventIds);
        break;
    }
    pump(streamId);
  }

  function launch(streamId: string, flight: Flight) {
    const sent = { ...flight, notBefore: null };
    states.set(streamId, { ...stateOf(streamId), flight: sent });
    void attempt(streamId, sent.entries).then((report) =>
      settle(streamId, sent, report),
    );
  }

  function pump(streamId: string) {
    if (connectivity.isOffline()) return;
    const { flight, solo } = stateOf(streamId);
    if (flight) {
      if (flight.notBefore !== null && flight.notBefore <= clock.now()) {
        launch(streamId, flight);
      }
      return;
    }
    const entries = nextBatch(outboxOf(hub.record(streamId)), solo);
    if (entries.length > 0) {
      launch(streamId, { entries, attempt: 0, notBefore: null });
    }
  }

  function pumpAll() {
    for (const streamId of hub.streams()) pump(streamId);
  }

  // 通信の回復で、再送の待機中の要求をすぐに再送する(試行の番号は消費しない)。
  function recoverOnline() {
    const now = clock.now();
    for (const [streamId, { flight, solo }] of [...states]) {
      if (flight && flight.notBefore !== null) {
        states.set(streamId, { solo, flight: { ...flight, notBefore: now } });
      }
    }
    pumpAll();
  }

  return {
    start() {
      hub.subscribe((change) => pump(change.streamId));
      connectivity.onOnline(recoverOnline);
      pumpAll();
    },
  };
}
