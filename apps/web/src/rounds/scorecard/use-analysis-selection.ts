import { useState } from "react";
import {
  type Distance,
  type RoundState,
  selectedDistances,
  selectedNumbers,
  toggleDistance,
} from "../rules";

export type AnalysisMeasure = "count" | "percent";
export type TrendMeasure = "total" | "average";

// 分析条件(対象の距離、射手、エンドと射順の番号)、条件の領域の開閉、グラフの値(得点分布は本数か割合、得点推移は合計か平均)。記録と分析を切り替えても残るよう、詳細の画面が持つ。
// 対象の距離が無くなれば有効な選択に、選んだ射手の矢が無くなれば「指定なし」(null)に直す。エンドと射順は、対象に無い番号を数えないだけで、選び直すまで残す。
export function useAnalysisSelection({
  distances,
  shots,
}: Pick<RoundState, "distances" | "shots">) {
  const [open, setOpen] = useState(false);
  const [distanceIds, setDistanceIds] = useState<string[]>([]);
  const [shooter, setShooter] = useState<number | null>(null);
  const [chosenEnds, setEndNumbers] = useState<number[]>([]);
  const [chosenShots, setShotNumbers] = useState<number[]>([]);
  const [measure, setMeasure] = useState<AnalysisMeasure>("count");
  const [trendMeasure, setTrendMeasure] = useState<TrendMeasure>("total");
  const selected = selectedDistances(distances, distanceIds);
  const selectedIds = selected.map((d) => d.id);
  const shooterNumbers = [...new Set(shots.map((s) => s.shooter_number))].sort(
    (a, b) => a - b,
  );
  // 描画中に状態を直し、無くなったものが戻っても選び直さない。
  if (selectedIds.join() !== distanceIds.join()) setDistanceIds(selectedIds);
  if (shooter !== null && !shooterNumbers.includes(shooter)) setShooter(null);
  // エンドと射順の選択肢は、対象の素点入力の距離の構成のうち最大まで。
  const scored = selected.filter((d) => d.mode === "shots");
  const totalEnds = Math.max(0, ...scored.map((d) => d.total_ends));
  const arrowsPerEnd = Math.max(0, ...scored.map((d) => d.arrows_per_end));
  return {
    open,
    toggleOpen: () => setOpen((current) => !current),
    selected,
    toggleDistance: (distance: Distance) =>
      setDistanceIds(toggleDistance(selected, distance)),
    shooterNumbers,
    shooter,
    setShooter,
    totalEnds,
    endNumbers: selectedNumbers(chosenEnds, totalEnds),
    setEndNumbers,
    arrowsPerEnd,
    shotNumbers: selectedNumbers(chosenShots, arrowsPerEnd),
    setShotNumbers,
    measure,
    setMeasure,
    trendMeasure,
    setTrendMeasure,
  };
}
