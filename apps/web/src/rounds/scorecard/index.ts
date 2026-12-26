// 詳細の画面(/rounds/<id>)。開く手順、画面の寿命の状態(指しているマス、選んだ射手、戻す・進むの列)、プリセットとして保存するダイアログを持つ。
export { prepareRound } from "./opening";
export { RoundDetailScreen } from "./round-detail-screen";
export { roundIdOfPath } from "./round-path";
export { type ScorecardDeps, ScorecardProvider } from "./scorecard-context";
