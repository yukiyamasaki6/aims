// 端末の記録(サーバーの写しと、未送信の変更)の唯一の持ち主。意図の受付、保存、送信、取得、保持を内側に持つ。
export type { LocalList, LocalRound, RefreshResult, RoundView } from "./core";
export { createRoundRecords, type RoundRecords } from "./round-records";
export {
  RoundRecordsProvider,
  useLocalList,
  useRoundRecords,
} from "./round-records-context";
