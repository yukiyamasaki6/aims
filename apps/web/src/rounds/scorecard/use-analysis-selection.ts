import { useState } from "react";
import { distanceCombinations, type RoundState } from "../rules";

export type AnalysisUnit = "distance" | "combination";
export type AnalysisMeasure = "count" | "percent";

// 分析の単位、単位ごとに選んだ対象、射手、グラフの値(本数か割合)、絞り込む射順とエンド(nullは「全」)。記録と分析を切り替えても残るよう、詳細の画面が持つ。
// 選んだ対象が無くなれば先頭に、選んだ射手の矢が無くなれば「指定なし」(null)に戻す。
export function useAnalysisSelection({
  distances,
  shots,
}: Pick<RoundState, "distances" | "shots">) {
  const [unit, setUnit] = useState<AnalysisUnit>("distance");
  const [chosen, setChosen] = useState<Record<AnalysisUnit, string | null>>({
    distance: null,
    combination: null,
  });
  const [shooter, setShooter] = useState<number | null>(null);
  const [measure, setMeasure] = useState<AnalysisMeasure>("count");
  const [shotNumber, setShotNumber] = useState<number | null>(null);
  const [endNumber, setEndNumber] = useState<number | null>(null);
  const targets =
    unit === "distance"
      ? distances.map((d) => ({ key: d.id, distances: [d] }))
      : distanceCombinations(distances);
  const shooterNumbers = [...new Set(shots.map((s) => s.shooter_number))].sort(
    (a, b) => a - b,
  );
  const target = targets.find((t) => t.key === chosen[unit]) ?? targets[0];
  // 描画中に状態を直し、無くなったものが戻っても選び直さない。
  if (chosen[unit] !== null && chosen[unit] !== target?.key) {
    setChosen({ ...chosen, [unit]: null });
  }
  if (shooter !== null && !shooterNumbers.includes(shooter)) setShooter(null);
  return {
    unit,
    setUnit,
    targets,
    target,
    chooseTarget: (key: string) => setChosen({ ...chosen, [unit]: key }),
    shooterNumbers,
    shooter,
    setShooter,
    measure,
    setMeasure,
    shotNumber,
    setShotNumber,
    endNumber,
    setEndNumber,
  };
}
