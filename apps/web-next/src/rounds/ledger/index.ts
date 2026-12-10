// 端末の記録(サーバーの写しと、未送信の変更)の唯一の持ち主。意図の受付、保存、送信、取得、保持を内側に持つ。
// 外部との接続(端末の保存、送信、写しの取得)の生成は、`rounds`の生成関数が組み立てて所有者へ渡すため、ここから出す。
export {
  createRecordStorage,
  type RecordStorage,
} from "./browser-record-storage";
export type {
  Applied,
  LocalList,
  LocalRound,
  RefreshResult,
  RoundView,
} from "./core";
export {
  createRoundFetcher,
  type RoundFetcher,
  type RoundReadDatabase,
} from "./round-fetcher";
export {
  createRoundRecords,
  type RoundRecords,
  type RoundRecordsDeps,
  type TargetFaceSource,
} from "./round-records";
export {
  RoundRecordsProvider,
  useLocalList,
  useRoundRecords,
  useRoundView,
} from "./round-records-context";
export {
  createRoundSender,
  type RoundSender,
  type RoundWriteDatabase,
} from "./round-sender";
