// 送信の失敗の分類。

const BASE_DELAY_MS = 3000;
const MAX_DELAY_MS = 60000;

// 捨てる失敗のSQLSTATE。認可の拒否、今の状態では行えない拒否、契約の不一致だけが対象になる。
const DISCARD_CODES = ["PT403", "PT409", "PT422"];

// 送信の失敗。`code`はサーバーの関数が返したSQLSTATEで、通信の失敗、送れなかったときなどは持たない。
export type SyncFailure = {
  readonly code?: string;
};

// 失敗した送信の次に行うこと。
// retryは待機時間の後に同じ要求を送り直し、discardは変更を捨て、isolateは単独の要求へ切り分ける。
type FailureDecision =
  | { type: "retry"; delayMs: number }
  | { type: "discard" }
  | { type: "isolate" };

// 送り直しの待機時間。初回を0とする試行の番号から指数で伸ばし、上限で止める。回数の上限は置かない。
function retryDelayMs(attemptIndex: number): number {
  return Math.min(BASE_DELAY_MS * 2 ** attemptIndex, MAX_DELAY_MS);
}

// 失敗した送信の扱い。`attemptIndex`は初回を0とする試行の番号、`batchSize`は要求の変更の数。
// 送り直しても結果が変わらない3種の拒否だけを捨て、それ以外は全て送り直す。種類の分からない失敗(関数が見つからない、応答の形が違う、など)は、配信の直後の反映の遅れでも起きるので、捨てると記録を失う。
// 捨てる失敗が複数の変更の要求で起きたときは、拒否された変更だけを捨てるため、切り分ける。
export function decideSyncResult(
  failure: SyncFailure,
  attemptIndex: number,
  batchSize: number,
): FailureDecision {
  if (failure.code === undefined || !DISCARD_CODES.includes(failure.code)) {
    return { type: "retry", delayMs: retryDelayMs(attemptIndex) };
  }
  return batchSize > 1 ? { type: "isolate" } : { type: "discard" };
}
