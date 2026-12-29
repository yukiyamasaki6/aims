import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DistanceInfo, lookupTargetFace } from "../parts";
import {
  compareDistancePosition,
  endScores,
  type RoundState,
  scoreDistribution,
  type TargetFaceOption,
} from "../rules";
import { ScoreChart } from "./score-chart";
import { TrendChart } from "./trend-chart";
import type { useAnalysisSelection } from "./use-analysis-selection";

// ラウンドの分析の表示。対象の距離の見出しと、分析条件で絞った矢の分析機能(得点分布、得点推移)を置く。分析機能は矢を絞り込まない。
export function RoundAnalysis({
  state,
  targetFaces,
  selection,
}: {
  state: RoundState;
  targetFaces: TargetFaceOption[];
  selection: ReturnType<typeof useAnalysisSelection>;
}) {
  const t = useTranslations("rounds");
  const { selected, shooter, endNumbers, shotNumbers } = selection;
  const [first] = selected;
  if (!first) return <Notice>{t("analysisNoDistances")}</Notice>;
  const face = lookupTargetFace(targetFaces, first.target_face_id);
  const scored = selected.filter((d) => d.mode === "shots");
  const scoredIds = new Set(scored.map((d) => d.id));
  const targetShots = state.shots.filter(
    (s) =>
      scoredIds.has(s.distance_id) &&
      (shooter === null || s.shooter_number === shooter),
  );
  const { rows, total } = scoreDistribution(
    face === "missing" ? undefined : face,
    targetShots.filter(
      (s) =>
        (shotNumbers.length === 0 || shotNumbers.includes(s.shot_number)) &&
        (endNumbers.length === 0 || endNumbers.includes(s.end_number)),
    ),
  );
  // 数える矢が無いときは、分布の場所に理由を示す。
  const notice =
    scored.length === 0
      ? t("analysisTotalOnly")
      : total === 0
        ? t("analysisNoShots")
        : null;
  // 距離の番号は、ラウンドの中の射つ順である。
  const ordered = [...state.distances].sort(compareDistancePosition);
  const distanceNumbers = new Map(
    scored.map((d) => [d.id, ordered.findIndex((o) => o.id === d.id) + 1]),
  );
  const cellsPerEnd = Math.max(
    0,
    ...scored.map((d) =>
      shotNumbers.length === 0
        ? d.arrows_per_end
        : shotNumbers.filter((n) => n <= d.arrows_per_end).length,
    ),
  );
  // 射数/エンドと総エンド数は、対象の距離の全てで同じときだけ示す。
  const sameEnds = selected.every(
    (d) =>
      d.arrows_per_end === first.arrows_per_end &&
      d.total_ends === first.total_ends,
  );
  return (
    <div data-testid="analysis-distribution" className="flex flex-col gap-6">
      {/* 対象の見出しは、記録の距離カードの見出しと同じ部品と寸法で置く。 */}
      <div className="px-3 py-2 text-sm">
        <DistanceInfo
          distance={first.distance}
          isMarked={first.is_marked}
          format={state.roundConfig.format}
          face={face}
          arrowsPerEnd={sameEnds ? first.arrows_per_end : undefined}
          totalEnds={sameEnds ? first.total_ends : undefined}
        />
      </div>
      {scored.length > 0 && scored.length < selected.length && (
        <Notice>{t("analysisTotalExcluded")}</Notice>
      )}
      <ScoreChart
        rows={rows}
        notice={notice}
        total={total}
        measure={selection.measure}
        onMeasureChange={selection.setMeasure}
      />
      <TrendChart
        ends={endScores(scored, state.shots, {
          shooter,
          endNumbers,
          shotNumbers,
        })}
        cellsPerEnd={cellsPerEnd}
        distanceNumbers={distanceNumbers}
        notice={notice}
        measure={selection.trendMeasure}
        onMeasureChange={selection.setTrendMeasure}
      />
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="text-center text-muted-foreground text-sm">{children}</p>
  );
}
