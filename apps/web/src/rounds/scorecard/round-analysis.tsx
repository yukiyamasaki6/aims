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
import { GroupingChart } from "./grouping-chart";
import { ScoreChart } from "./score-chart";
import { TrendChart } from "./trend-chart";
import type { useAnalysisSelection } from "./use-analysis-selection";

// ラウンドの分析の表示。対象の距離の見出しと、分析条件で絞った矢の分析機能(得点分布、グルーピング、得点推移)を置く。分析機能は矢を絞り込まない。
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
  const countedShots = targetShots.filter(
    (s) =>
      (shotNumbers.length === 0 || shotNumbers.includes(s.shot_number)) &&
      (endNumbers.length === 0 || endNumbers.includes(s.end_number)),
  );
  const { rows, total } = scoreDistribution(
    face === "missing" ? undefined : face,
    countedShots,
  );
  // 数える矢が無いときは、グラフの場所に理由を示す。
  const notice = total === 0 ? t("analysisNoShots") : null;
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
      {/* 枠は、最小の幅(375pxの画面の枠の幅)を保って、入るだけ横に並べる。高さと中の行は、横に並んだ枠だけが揃う。 */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19.4375rem),1fr))] gap-6">
        <ScoreChart
          rows={rows}
          notice={notice}
          total={total}
          measure={selection.measure}
          onMeasureChange={selection.setMeasure}
        />
        {face !== "missing" && (
          // 距離(m)か的が変わったら作り直し、図の拡大と位置をはじめに戻す。
          <GroupingChart
            key={`${first.target_face_id}:${first.distance ?? first.id}`}
            face={{ ...face, format: state.roundConfig.format }}
            shots={countedShots}
          />
        )}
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
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="text-center text-muted-foreground text-sm">{children}</p>
  );
}
