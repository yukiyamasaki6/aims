// ラウンドの記録の能力。子(規則、的とプリセットの写し、記録の持ち主、共通の表示部品、所有者の操作、画面)の分け方を、入口と履歴から隠す。
// 入口向け：生成関数(`createRounds`)と文脈。生成物は、記録の持ち主の開始・利用者・保存の完了待ち・古い版の通知を持つ。
// 履歴向け：カードとカードからの削除・外れる確認、端末の一覧、読める範囲が変わった通知(生成物の`onAccessChanged`)、一覧の項目の型、的の型と表示と選択、種別・弓種・区分・天気・風の表示名、天気と風の絵、規則の定数と点数の並び、距離の小計と射った本数。
// 画面：ホーム、開始、詳細(サインイン後のレイアウトの画面の表が読む)。

// 画面：ホーム(/rounds)
export { RoundsHomeScreen } from "./home";
// 端末の一覧
export { useLocalList } from "./ledger";
// 画面：参加(/rounds/join)
export { RoundJoinScreen, useRoundCardLeave } from "./membership";
// カード
// 的の型と表示と選択、種別と弓種の表示名
export {
  DistanceCards,
  type DistanceListItem,
  FILTER_ALL,
  filterTargetFaces,
  lookupTargetFace,
  RoundCards,
  RoundCardsSkeleton,
  type RoundListItem,
  RowNotice,
  TargetFaceFilters,
  TargetFaceIcon,
  TargetFaceInfo,
  TargetFaceList,
  useOptionLabels,
  useRoundCardDelete,
  WeatherIcon,
  WindIcon,
} from "./parts";
// 生成関数と文脈
export { createRounds, type Rounds, type RoundsDeps } from "./rounds";
export { RoundsProvider, useSavedTargetFaces } from "./rounds-context";

// 規則の型と定数、点数の並び、距離の小計と射った本数
export {
  type BowTypeOption,
  type CategoryOption,
  DISTANCE_LIMITS,
  type DistanceMode,
  distanceArrows,
  distanceSubtotal,
  type FormatOption,
  type RoundMode,
  scoreKeysFor,
  type TargetFaceOption,
  type WeatherOption,
  type WindOption,
} from "./rules";
// 画面：詳細(/rounds/<id>)
export { RoundDetailScreen } from "./scorecard";
// 画面：開始(/rounds/new)
export { RoundStartScreen } from "./start";
