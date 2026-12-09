import type { SyncResultDecision } from "./send-queue";

const BASE_DELAY_MS = 3000;
const MAX_DELAY_MS = 60000;

// 破棄する失敗のSQLSTATE。認可の拒否、今の状態では行えない拒否、契約の不一致だけが対象になる。
const DISCARD_CODES = ["PT403", "PT409", "PT422"];

// 送信の失敗。`code`はRPCが返したSQLSTATEで、通信の失敗、送れなかったときなどは持たない。
export type SyncFailure = {
  readonly code?: string;
};

// 再試行の待機時間。初回を0とする試行の番号から指数で伸ばし、上限で止める。
function retryDelayMs(attemptIndex: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** attemptIndex, MAX_DELAY_MS);
}

// 失敗した送信の扱い。attemptIndexは初回を0とする試行の番号、batchSizeは要求の操作の数。
// 認可の拒否(PT403)、今の状態では行えない拒否(PT409)、契約の不一致(PT422)だけが、再送しても結果が変わらないため破棄し、それ以外は全て再試行する。
// 破棄する失敗が複数の操作の要求で起きたときは、単独で拒否された操作だけを破棄するため、切り分ける。
export function decideSyncResult(
  failure: SyncFailure,
  attemptIndex: number,
  batchSize: number,
): SyncResultDecision {
  if (failure.code === undefined || !DISCARD_CODES.includes(failure.code)) {
    return { type: "retry", delayMs: retryDelayMs(attemptIndex) };
  }
  return batchSize > 1 ? { type: "isolate" } : { type: "discard" };
}
