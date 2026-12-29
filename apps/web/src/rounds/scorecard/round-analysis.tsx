import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { DistanceInfo, lookupTargetFace } from "../parts";
import {
  type RoundState,
  scoreDistribution,
  scoreStatistics,
  type TargetFaceOption,
} from "../rules";
import { ScoreChart } from "./score-chart";
import type { useAnalysisSelection } from "./use-analysis-selection";

// ラウンドの分析の表示。対象の距離の見出しと、分析条件で絞った矢の分析機能(得点分布)を置く。分析機能は矢を絞り込まない。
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
  const scoringFace = face === "missing" ? undefined : face;
  // 絞り込む前の本数。0なら、分布の代わりに理由を示す。
  const { total: recorded } = scoreDistribution(scoringFace, targetShots);
  const { rows, total } = scoreDistribution(
    scoringFace,
    targetShots.filter(
      (s) =>
        (shotNumbers.length === 0 || shotNumbers.includes(s.shot_number)) &&
        (endNumbers.length === 0 || endNumbers.includes(s.end_number)),
    ),
  );
  // 的の情報が無いことは、見出しが示すので、分布の区画は置かない。
  const notice =
    scored.length === 0
      ? t("analysisTotalOnly")
      : face !== "missing" && recorded === 0
        ? t("analysisNoShots")
        : null;
  const counted = scored.length > 0 && face !== "missing" && recorded > 0;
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
      {(notice || counted) && (
        <div className="rounded-xl border bg-card text-card-foreground text-sm shadow-sm">
          {notice && (
            <div className="flex flex-col gap-3 px-3 py-3">
              <ChartHeading />
              <Notice>{notice}</Notice>
            </div>
          )}
          {counted && (
            <ScoreChart
              heading={<ChartHeading />}
              rows={rows}
              total={total}
              statistics={scoreStatistics(rows)}
              measure={selection.measure}
              onMeasureChange={selection.setMeasure}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="text-center text-muted-foreground text-sm">{children}</p>
  );
}

function ChartHeading() {
  const t = useTranslations("rounds");
  return (
    <h2 className="font-semibold text-base">{t("analysisChartHeading")}</h2>
  );
}
