// 端末の記録の値の関数(純粋)。状態を持たず、記録の所有者(`rounds/ledger`)だけが読む。
// 内側は責務ごとのファイルで、向きは 記録の値(record)←保持の規則(retention)・サーバーの行(server-round)←取得の判断と券(fetch-ticket)、記録←表示と一覧(view)・意図(intent)、記録←送信の組(send-batch)・失敗の分類(send-failure)←送信の状態(send-stream)、実行の門(flight-gate) の1方向である。
export {
  type Acceptance,
  acceptBulk,
  acceptFetched,
  issueBulkTicket,
  issueFetchTicket,
  type RefreshResult,
  refreshPlan,
} from "./fetch-ticket";
export {
  beginFlight,
  endFlight,
  IDLE_GATE,
} from "./flight-gate";
export { type Applied, appendIntent } from "./intent";
export {
  appendPending,
  applySendResults,
  commitFetched,
  EMPTY_RECORD,
  hasUnsent,
  type OutboxItem,
  outboxOf,
  type RecordBase,
  type RecordSendResult,
  type RoundBase,
  type RoundRecord,
  recordOfStored,
  retireItems,
  type StoredGroup,
} from "./record";
export { keepsRoundBase } from "./retention";
export { isShotOperation, type ShotOperation } from "./send-batch";
export type { SyncFailure } from "./send-failure";
export {
  type Flight,
  IDLE_STREAM,
  launchNext,
  resumeWaiting,
  type SendStream,
  settleFailed,
  settleSucceeded,
} from "./send-stream";
export type { ServerRound } from "./server-round";
export {
  deriveRound,
  hasAllTargetFaces,
  type LocalList,
  type LocalRound,
  localListOf,
  type RoundView,
} from "./view";
