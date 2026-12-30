import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/ui";
import { type endScores, trendStatistics } from "../rules";
import { ChartCard, ChartNotice, ChartStats } from "./chart-card";
import { isValueBelow, trendRange } from "./trend-scale";
import type { TrendMeasure } from "./use-analysis-selection";

const MEASURES: readonly TrendMeasure[] = ["total", "average"];

// この数を超えるエンドは幅に収めず、この数を収めたときの間隔を保って横にスクロールする。
const FITTED_ENDS = 12;

// 平均の縦軸の幅の下限。値の差が小さいときに大きく見せない。
const AVERAGE_MIN_SPAN = 2;

// 得点推移のカード。エンドごとの得点を折れ線で示し、下にその値の最高、最低、標準偏差を置く。矢の無いエンドは点を置かずに線を切る。矢の絞り込みは、呼ぶ側の分析条件が持つ。
// 矢が無いときも同じ形で描き、高さを変えない。`notice`は線の場所に重ねる理由の文。
export function TrendChart({
  ends,
  cellsPerEnd,
  distanceNumbers,
  notice,
  measure,
  onMeasureChange,
}: {
  ends: ReturnType<typeof endScores>;
  // 1エンドで数えるマスの数。距離で違うときは多い方。
  cellsPerEnd: number;
  // 対象の距離のIDと、射つ順の番号。2つ以上あるときは、境目と番号を示す。
  distanceNumbers: ReadonlyMap<string, number>;
  notice: string | null;
  measure: TrendMeasure;
  onMeasureChange: (measure: TrendMeasure) => void;
}) {
  const t = useTranslations("rounds");
  const values = ends.map((e) => {
    if (e.count === 0) return null;
    return measure === "total" ? e.sum : e.sum / e.count;
  });
  const range = trendRange(
    values,
    measure === "total" ? cellsPerEnd * 2 : AVERAGE_MIN_SPAN,
  );
  // 縦軸の下端からの割合。
  const ratioOf = (value: number) =>
    range ? (value - range.low) / (range.high - range.low) : 0;
  const labelOf = (value: number) =>
    measure === "total" ? String(value) : value.toFixed(1);
  const { max, min, deviation } = trendStatistics(
    values.filter((v) => v !== null),
  );
  const stats = [
    {
      id: "trend-max",
      label: t("analysisMax"),
      value: max === null ? "-" : labelOf(max),
    },
    {
      id: "trend-min",
      label: t("analysisMin"),
      value: min === null ? "-" : labelOf(min),
    },
    {
      id: "trend-deviation",
      label: t("analysisDeviation"),
      value: deviation === null ? "-" : deviation.toFixed(2),
    },
  ];
  // 隣り合う点を結ぶ線。
  const lines = values.flatMap((value, index) => {
    const next = values[index + 1];
    if (value === null || next === null || next === undefined) return [];
    return [{ index, from: ratioOf(value), to: ratioOf(next) }];
  });
  return (
    <ChartCard
      title={t("analysisTrendHeading")}
      control={
        <SegmentedControl
          label={t("analysisTrendMeasureLabel")}
          options={MEASURES.map((value) => ({
            value,
            label: t(`analysisTrendMeasure.${value}`),
          }))}
          value={measure}
          onChange={onMeasureChange}
          testId="analysis-trend-measure"
        />
      }
    >
      <div className="relative flex min-h-40 flex-col text-xs tabular-nums">
        {/* 上の余白は距離の番号、下の余白はエンドの番号が使う。 */}
        <div className="flex flex-1 flex-col overflow-x-auto pt-5 pb-6">
          <div
            className="relative flex-1 border-b"
            style={{
              width:
                ends.length > FITTED_ENDS
                  ? `${(ends.length / FITTED_ENDS) * 100}%`
                  : undefined,
            }}
          >
            {/* 点と値の置き場は、上下に値の高さを残す。 */}
            {lines.length > 0 && (
              <svg
                aria-hidden="true"
                className="absolute inset-x-0 top-5 h-[calc(100%-2.5rem)] w-full overflow-visible"
                viewBox={`0 0 ${ends.length} 1`}
                preserveAspectRatio="none"
              >
                {lines.map((line) => (
                  <line
                    key={line.index}
                    x1={line.index + 0.5}
                    y1={1 - line.from}
                    x2={line.index + 1.5}
                    y2={1 - line.to}
                    stroke="currentColor"
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
            )}
            <ul className="absolute inset-0 flex">
              {ends.map((e, index) => {
                const value = values[index];
                const number = distanceNumbers.get(e.distanceId) ?? 0;
                const starts = ends[index - 1]?.distanceId !== e.distanceId;
                return (
                  <li
                    key={`${e.distanceId}-${e.end}`}
                    data-testid={`analysis-trend-${number}-${e.end}`}
                    className={`relative min-w-0 flex-1 ${starts && index > 0 ? "border-l" : ""}`}
                  >
                    {distanceNumbers.size > 1 && starts && (
                      <span className="absolute bottom-full left-0 whitespace-nowrap pb-1 text-muted-foreground">
                        {t("analysisTrendDistance", { number: String(number) })}
                      </span>
                    )}
                    {value !== null && (
                      <span className="absolute inset-x-0 top-5 bottom-5">
                        <span className="sr-only">
                          {t("analysisTrendPoint", {
                            distance: String(number),
                            end: String(e.end),
                            value: labelOf(value),
                          })}
                        </span>
                        <span
                          aria-hidden="true"
                          className="absolute left-1/2 size-1.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-foreground"
                          style={{ bottom: `${ratioOf(value) * 100}%` }}
                        />
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 flex justify-center whitespace-nowrap"
                          style={
                            isValueBelow(values, index)
                              ? {
                                  top: `calc(${(1 - ratioOf(value)) * 100}% + 4px)`,
                                }
                              : {
                                  bottom: `calc(${ratioOf(value) * 100}% + 4px)`,
                                }
                          }
                        >
                          {labelOf(value)}
                        </span>
                      </span>
                    )}
                    <span className="absolute inset-x-0 top-full pt-1 text-center">
                      {e.end}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        {/* 理由の文は、横にスクロールしない位置で、グラフの高さの中央に置く。 */}
        {notice && (
          <div className="absolute inset-x-0 top-5 bottom-6">
            <ChartNotice>{notice}</ChartNotice>
          </div>
        )}
      </div>
      <ChartStats stats={stats} />
    </ChartCard>
  );
}
