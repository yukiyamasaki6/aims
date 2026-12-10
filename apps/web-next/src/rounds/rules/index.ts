// ラウンドの規則(純粋)。サーバーも裁定する判断か、端末とサーバーが同じ答えを出す必要がある判断と、その型だけを置く。
// 内側は責務ごとのファイルで、向きは 値の語彙と上限(limits)・行と並び(round)←マス(shot-cell)・射手(shooters)・的(target-face)←プリセット(preset)←変更(operations)←状態(state)←変更の反映(apply)、採点(scoring)←反映・構成の検証(validation) の1方向である。
export {
  type AppliedOperation,
  applyOperation,
  applyOperations,
  reopeningRequired,
} from "./apply";
export {
  BOW_TYPE_OPTIONS,
  type BowTypeOption,
  DISTANCE_LIMITS,
  exceedsNameLimit,
  FORMAT_OPTIONS,
  type FormatOption,
  NAME_MAX_LENGTH,
} from "./limits";
export {
  changesDistanceStructure,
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
  type ShotValue,
  type SyncOperation,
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
  comparePositionKey,
  type Distance,
  nextPositionKey,
  type RoundConfig,
  type RoundOwner,
  type RoundStatus,
  type Shot,
} from "./round";
export {
  endSubtotal,
  type ScoreSummary,
  type ScoringTargetFace,
  scoreKeysFor,
  shotFitsDistance,
  shotsFitDistance,
  summarizeDistance,
  summarizeRound,
} from "./scoring";
export {
  ownerOfShooterNumber,
  ownersWithNumber,
  SHOOTER_NUMBERS,
} from "./shooters";
export {
  cellOfShot,
  isSameCell,
  type ShotCell,
  shotAt,
  shotCellKey,
} from "./shot-cell";
export {
  type DistanceRow,
  isRoundInProgress,
  type RoundState,
  type RoundTables,
  roundTablesFromCreated,
  selectRoundState,
} from "./state";
export {
  FILTER_ALL,
  filterTargetFaces,
  lookupTargetFace,
  type TargetFaceOption,
  type TargetFaceRing,
  type TargetFaceSpotLayout,
  type TargetFaceView,
} from "./target-face";
export {
  type DistanceConfigErrors,
  type DistanceDraft,
  type RoundConfigErrors,
  validateDistanceDraft,
  validateRoundConfig,
} from "./validation";
