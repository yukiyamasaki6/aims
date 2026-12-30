// ラウンドの規則(純粋)。サーバーも裁定する判断か、端末とサーバーが同じ答えを出す必要がある判断、表示の集計と画面の間で共有する採点の値、それらの型だけを置く。
// 内側は責務ごとのファイルで、向きは 値の語彙と上限(limits)・行と並び(round)←マス(shot-cell)・的(target-face)←プリセット(preset)←変更(operations)←状態(state)←変更の反映(apply)、採点(scoring)←反映・構成の検証(validation) の1方向である。
export {
  type AppliedOperation,
  applyOperation,
  applyOperations,
  reopeningRequired,
} from "./apply";
export { shotGrouping } from "./grouping";
export {
  ARROW_COUNT_MAX,
  BOW_TYPE_OPTIONS,
  type BowTypeOption,
  CATEGORY_OPTIONS,
  type CategoryOption,
  DISTANCE_LIMITS,
  type DistanceMode,
  FORMAT_OPTIONS,
  type FormatOption,
  NAME_MAX_LENGTH,
  type RoundMode,
  SHOOTER_NUMBERS,
  WEATHER_OPTIONS,
  type WeatherOption,
  WIND_OPTIONS,
  type WindOption,
} from "./limits";
export {
  type DistanceChanges,
  distanceChangesOf,
  distanceDisabledOperation,
  distanceToAdd,
  distanceUpdatedOperation,
  type NewRoundInput,
  type RoundChanges,
  roundChangesOf,
  roundCreatedOperation,
  roundDisabledOperation,
  roundUpdatedOperation,
  type SheetRoundInput,
  type ShotValue,
  type SyncOperation,
  sheetRoundOperations,
  shotOperation,
  shotValueAt,
  statusOperation,
} from "./operations";
export {
  type Preset,
  type PresetRecord,
  type Presets,
  presetDistancesInOrder,
} from "./preset";
export {
  compareDistancePosition,
  type Distance,
  nextPositionKey,
  type RoundConfig,
  type RoundOwner,
  type RoundStatus,
  type Shot,
} from "./round";
export {
  distanceArrows,
  distanceSubtotal,
  endScores,
  endSubtotal,
  isSameCondition,
  MISS_SCORE,
  type ScoreSummary,
  type ScoringTargetFace,
  scoreDistribution,
  scoreKeysFor,
  scoreStatistics,
  selectedDistances,
  selectedNumbers,
  summarizeDistance,
  summarizeRound,
  toggleDistance,
  toggleNumber,
  trendStatistics,
} from "./scoring";
export {
  isSameCell,
  type ShotCell,
  shotAt,
} from "./shot-cell";
export {
  type DistanceRow,
  isRoundInProgress,
  type RoundState,
  type RoundTables,
  roundTablesFromCreated,
  selectRoundState,
} from "./state";
export type {
  TargetFaceLayout,
  TargetFaceOption,
  TargetFaceRing,
  TargetFaceSpotLayout,
  TargetFaceView,
} from "./target-face";
export {
  type CountInputValidation,
  type DistanceConfigErrors,
  type DistanceDraft,
  type RoundConfigErrors,
  validateArrowCountInput,
  validateDistanceDraft,
  validateRoundConfig,
  validateTotalInput,
} from "./validation";
