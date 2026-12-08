import type { OutboxItem } from "../domain/send-queue";
import type { SyncFailure } from "../domain/sync-failure";
import type { RoundRecordHub } from "./round-record-hub";

// 操作ごとの、サーバーの判定結果。`appliedFields`は、項目に分ける操作で効いた項目で、それ以外はnull。
// 効かなかった項目の中身(項目名と理由)は取り込まず、あるかどうかだけを持つ。
export type OpResult = {
  applied: boolean;
  appliedFields: string[] | null;
  hasRejectedFields: boolean;
};

// 送信が成功したときは、要求の操作と同じ順の判定結果を返す。
export type SendOutcome =
  | { ok: true; results: OpResult[] }
  | { ok: false; failure: SyncFailure };

// 書き込みのRPC。例外: 投げることがある(送信器が再試行する失敗に変える)。
export type RoundTransport = {
  send(entries: readonly OutboxItem[]): Promise<SendOutcome>;
};

// 送信の結果。成功したときは、効かなかった操作か項目があったか(diverged)を持つ。
export type SendReport =
  | { ok: true; diverged: boolean }
  | { ok: false; failure: SyncFailure };

// 操作の送信と、確定の記録。
export function createOperationSending(deps: {
  hub: Pick<RoundRecordHub, "applySendResults">;
  transport: RoundTransport;
}) {
  const { hub, transport } = deps;
  return {
    // 成功したら記録へ確定を書き、効かなかった操作を外す。
    async send(
      streamId: string,
      entries: readonly OutboxItem[],
    ): Promise<SendReport> {
      const outcome = await transport.send(entries);
      if (!outcome.ok) return outcome;
      const diverged = hub.applySendResults(
        streamId,
        entries.map((entry) => entry.eventId),
        outcome.results,
      );
      return { ok: true, diverged };
    },
  };
}

export type OperationSending = ReturnType<typeof createOperationSending>;
