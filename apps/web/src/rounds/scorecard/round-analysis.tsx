import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SegmentedControl, Select, Tabs } from "@/ui";
import {
  DistanceInfo,
  lookupTargetFace,
  TargetFaceIcon,
  useDistanceLabel,
} from "../parts";
import {
  type Distance,
  type RoundState,
  scoreDistribution,
  scoreStatistics,
  type TargetFaceOption,
} from "../rules";
import { ScoreChart } from "./score-chart";
import type {
  AnalysisUnit,
  useAnalysisSelection,
} from "./use-analysis-selection";
import { useShooterLabel } from "./use-shooter-label";

// 射手の選択欄の「指定なし」の値。射手の番号の文字列と重ならない。
const ALL_SHOOTERS = "all";

const UNITS: readonly AnalysisUnit[] = ["distance", "combination"];

// 得点分布の分析。射手(矢に2種類以上の番号があるときだけ)、単位の切り替え、対象のタブ、対象の分布を置く。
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
  const distanceLabel = useDistanceLabel();
  const shooterLabel = useShooterLabel(state.owners);
  const { unit, targets, target, shooter, shooterNumbers } = selection;
  if (!target) return <Notice>{t("analysisNoDistances")}</Notice>;
  const { format } = state.roundConfig;
  // 距離(m)の無い組み合わせは、表示が同じになるので、2つ以上あるときは並び順の番号で区別する。
  const unmeasured = targets.filter((t) => t.distances[0].distance === null);
  const tabs = targets.map((item, index) => {
    const {
      key,
      distances: [first],
    } = item;
    const label = distanceLabel(first.distance, first.is_marked, format);
    if (unit === "distance") {
      return {
        value: key,
        label: t("analysisDistanceTab", {
          number: String(index + 1),
          distance: label,
        }),
      };
    }
    const distance =
      unmeasured.length >= 2 && first.distance === null
        ? t("analysisNumberedDistance", {
            distance: label,
            number: String(unmeasured.indexOf(item) + 1),
          })
        : label;
    const face = lookupTargetFace(targetFaces, first.target_face_id);
    if (face === "missing") return { value: key, label: distance };
    return {
      value: key,
      label: (
        <>
          <TargetFaceIcon
            spots={face.target_face_spots}
            format={format}
            size={20}
          />
          {t("analysisCombinationTab", {
            distance,
            size: t("targetFaceSize", { size: String(face.size) }),
          })}
        </>
      ),
    };
  });
  return (
    <>
      {shooterNumbers.length >= 2 && (
        <Select
          label={t("analysisShooterLabel")}
          options={[
            { value: ALL_SHOOTERS, label: t("analysisShooterNone") },
            ...shooterNumbers.map((n) => ({
              value: String(n),
              label: shooterLabel(n),
            })),
          ]}
          value={shooter === null ? ALL_SHOOTERS : String(shooter)}
          onChange={(value) =>
            selection.setShooter(value === ALL_SHOOTERS ? null : Number(value))
          }
          testId="analysis-shooter"
        />
      )}
      <div className="flex justify-center">
        <SegmentedControl
          label={t("analysisUnitLabel")}
          options={UNITS.map((value) => ({
            value,
            label: t(`analysisUnit.${value}`),
          }))}
          value={unit}
          onChange={selection.setUnit}
          testId="analysis-unit"
        />
      </div>
      <Tabs
        label={t("analysisTargetLabel")}
        options={tabs}
        value={target.key}
        onChange={selection.chooseTarget}
      >
        <TargetDistribution
          unit={unit}
          distances={target.distances}
          shots={state.shots.filter(
            (s) => shooter === null || s.shooter_number === shooter,
          )}
          format={format}
          targetFaces={targetFaces}
          selection={selection}
        />
      </Tabs>
    </>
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

// 対象(1つの距離か、同じ条件の距離)の要約と分布。
function TargetDistribution({
  unit,
  distances,
  shots,
  format,
  targetFaces,
  selection,
}: {
  unit: AnalysisUnit;
  distances: Distance[];
  // 射手で絞った後の、ラウンドの矢。
  shots: RoundState["shots"];
  format: string;
  targetFaces: TargetFaceOption[];
  selection: ReturnType<typeof useAnalysisSelection>;
}) {
  const t = useTranslations("rounds");
  const [first] = distances;
  const face = lookupTargetFace(targetFaces, first.target_face_id);
  const scored = distances.filter((d) => d.mode === "shots");
  const scoredIds = new Set(scored.map((d) => d.id));
  const targetShots = shots.filter((s) => scoredIds.has(s.distance_id));
  const scoringFace = face === "missing" ? undefined : face;
  // 射順とエンドの選択肢は、対象の距離の構成のうち最大まで。対象に無い番号は「全」として扱う。
  const arrowsPerEnd = Math.max(0, ...scored.map((d) => d.arrows_per_end));
  const totalEnds = Math.max(0, ...scored.map((d) => d.total_ends));
  const shotNumber =
    selection.shotNumber !== null && selection.shotNumber <= arrowsPerEnd
      ? selection.shotNumber
      : null;
  const endNumber =
    selection.endNumber !== null && selection.endNumber <= totalEnds
      ? selection.endNumber
      : null;
  // 絞り込む前の本数。0なら、分布の代わりに理由を示す。
  const { total: recorded } = scoreDistribution(scoringFace, targetShots);
  const { rows, total } = scoreDistribution(
    scoringFace,
    targetShots.filter(
      (s) =>
        (shotNumber === null || s.shot_number === shotNumber) &&
        (endNumber === null || s.end_number === endNumber),
    ),
  );
  // 的の情報が無いことは、要約が示すので、分布の区画は置かない。
  const notice =
    scored.length === 0
      ? t("analysisTotalOnly")
      : face !== "missing" && recorded === 0
        ? t("analysisNoShots")
        : null;
  const counted = scored.length > 0 && face !== "missing" && recorded > 0;
  return (
    <div data-testid="analysis-distribution" className="flex flex-col gap-6">
      {/* 対象の要約は、記録の距離カードの見出しと同じ部品と寸法で、タブに接して置く。条件は、射数とエンド数が揃わないので省く。 */}
      <div className="px-3 py-2 text-sm">
        <DistanceInfo
          distance={first.distance}
          isMarked={first.is_marked}
          format={format}
          face={face}
          arrowsPerEnd={unit === "distance" ? first.arrows_per_end : undefined}
          totalEnds={unit === "distance" ? first.total_ends : undefined}
        />
      </div>
      {(notice || counted) && (
        <div className="flex flex-col gap-2">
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
                arrowsPerEnd={arrowsPerEnd}
                totalEnds={totalEnds}
                shotNumber={shotNumber}
                onShotNumberChange={selection.setShotNumber}
                endNumber={endNumber}
                onEndNumberChange={selection.setEndNumber}
              />
            )}
          </div>
          {scored.length > 0 && scored.length < distances.length && (
            <Notice>{t("analysisTotalExcluded")}</Notice>
          )}
        </div>
      )}
    </div>
  );
}
