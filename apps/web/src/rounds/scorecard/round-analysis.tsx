import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SegmentedControl, Select, Tabs } from "@/ui";
import { lookupTargetFace, TargetFaceIcon, useDistanceLabel } from "../parts";
import {
  type Distance,
  type RoundState,
  scoreDistribution,
  type TargetFaceOption,
} from "../rules";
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
  const tabs = targets.map(({ key, distances: [first] }, index) => {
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
    const face = lookupTargetFace(targetFaces, first.target_face_id);
    if (face === "missing") return { value: key, label };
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
            distance: label,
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

// 対象(1つの距離か、同じ組み合わせの距離)の見出しと分布。
function TargetDistribution({
  unit,
  distances,
  shots,
  format,
  targetFaces,
}: {
  unit: AnalysisUnit;
  distances: Distance[];
  // 射手で絞った後の、ラウンドの矢。
  shots: RoundState["shots"];
  format: string;
  targetFaces: TargetFaceOption[];
}) {
  const t = useTranslations("rounds");
  const distanceLabel = useDistanceLabel();
  const [first] = distances;
  const face = lookupTargetFace(targetFaces, first.target_face_id);
  const scored = new Set(
    distances.filter((d) => d.mode === "shots").map((d) => d.id),
  );
  const { rows, total } = scoreDistribution(
    face === "missing" ? undefined : face,
    shots.filter((s) => scored.has(s.distance_id)),
  );
  const notice =
    scored.size === 0
      ? t("analysisTotalOnly")
      : face === "missing"
        ? t("targetFaceMissing")
        : total === 0
          ? t("analysisNoShots")
          : null;
  return (
    <div className="flex flex-col gap-2">
      <div
        data-testid="analysis-distribution"
        className="rounded-xl border bg-card text-card-foreground text-sm shadow-sm"
      >
        <div className="flex items-center gap-3 border-b px-3 py-2">
          <div className="flex min-w-0 flex-col">
            <span>
              {distanceLabel(first.distance, first.is_marked, format)}
            </span>
            {unit === "distance" ? (
              <span>
                {t("distanceEnds", {
                  arrowsPerEnd: String(first.arrows_per_end),
                  totalEnds: String(first.total_ends),
                })}
              </span>
            ) : (
              face !== "missing" && (
                <span>{t("targetFaceSize", { size: String(face.size) })}</span>
              )
            )}
          </div>
          {face !== "missing" && (
            <TargetFaceIcon
              spots={face.target_face_spots}
              format={format}
              size={48}
            />
          )}
          {!notice && (
            <span
              data-testid="analysis-total"
              className="ml-auto font-semibold"
            >
              {t("analysisArrowCount", { count: String(total) })}
            </span>
          )}
        </div>
        {notice ? (
          <div className="px-3 py-4">
            <Notice>{notice}</Notice>
          </div>
        ) : (
          <ul className="py-1">
            {rows.map((row) => (
              <li
                key={row.scoreStr}
                data-testid={`analysis-row-${row.scoreStr}`}
                className="grid grid-cols-[1.5rem_1fr_3rem_2.5rem] items-center gap-2 px-3 py-1.5 tabular-nums"
              >
                <span className="text-center">{row.scoreStr}</span>
                {/* 横棒の長さは、100%を基準にする。白い帯の色でも見えるよう、縁を付ける。 */}
                <span aria-hidden="true" className="flex h-5">
                  {row.count > 0 && (
                    <span
                      className="rounded-r-sm border border-foreground/20"
                      style={{
                        width: `${(row.count / total) * 100}%`,
                        backgroundColor: row.color,
                      }}
                    />
                  )}
                </span>
                <span className="text-right">
                  {t("analysisArrowCount", { count: String(row.count) })}
                </span>
                <span className="text-right text-muted-foreground">
                  {t("analysisPercent", {
                    percent: String(Math.round((row.count / total) * 100)),
                  })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {scored.size > 0 && scored.size < distances.length && (
        <Notice>{t("analysisTotalExcluded")}</Notice>
      )}
    </div>
  );
}
