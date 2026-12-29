import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SegmentedControl } from "@/ui";
import type { scoreDistribution, scoreStatistics } from "../rules";
import { NumberFilter } from "./number-filter";
import { formatAverage } from "./score-colors";
import { scorePosition } from "./score-position";
import { Stat } from "./stat";
import type { AnalysisMeasure } from "./use-analysis-selection";

const MEASURES: readonly AnalysisMeasure[] = ["count", "percent"];

// 得点分布のカードの中身。見出しと値の切り替え、射順の絞り込み、エンドの絞り込みと縦棒グラフ、射数と平均と標準偏差の順に置く。グラフは、点数の低い順(M、…、10、X)に並べ、最大の本数の棒を高さいっぱいにして、平均点を縦線で示す。
export function ScoreChart({
  heading,
  rows,
  total,
  measure,
  onMeasureChange,
  statistics,
  arrowsPerEnd,
  totalEnds,
  shotNumber,
  onShotNumberChange,
  endNumber,
  onEndNumberChange,
}: {
  heading: ReactNode;
  // テンキーの順(中心から外へ、末尾がM)の点数ごとの本数。
  rows: ReturnType<typeof scoreDistribution>["rows"];
  // 絞り込んだ後の矢の本数。
  total: number;
  measure: AnalysisMeasure;
  onMeasureChange: (measure: AnalysisMeasure) => void;
  statistics: ReturnType<typeof scoreStatistics>;
  arrowsPerEnd: number;
  totalEnds: number;
  shotNumber: number | null;
  onShotNumberChange: (shotNumber: number | null) => void;
  endNumber: number | null;
  onEndNumberChange: (endNumber: number | null) => void;
}) {
  const t = useTranslations("rounds");
  const columns = [...rows].reverse();
  // 絞り込みで矢が無いときは、棒も平均の線も置かない。
  const max = Math.max(...columns.map((c) => c.count));
  // 割合は、列が狭いので「%」を付けず、数字だけにする。
  const labelOf = (count: number) =>
    String(measure === "count" ? count : Math.round((count / total) * 100));
  // Xの列は10と同じ点数なので、平均の位置には使わない。
  const averageColumn =
    statistics.average === null
      ? null
      : scorePosition(
          columns.filter((c) => c.scoreStr !== "X").map((c) => c.scoreInt),
          statistics.average,
        );
  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        {heading}
        <SegmentedControl
          label={t("analysisMeasureLabel")}
          options={MEASURES.map((value) => ({
            value,
            label: t(`analysisMeasure.${value}`),
          }))}
          value={measure}
          onChange={onMeasureChange}
          testId="analysis-measure"
        />
      </div>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-muted-foreground text-xs">
          {t("analysisShotNumber")}
        </span>
        <div className="min-w-0 overflow-x-auto">
          <NumberFilter
            label={t("analysisShotNumber")}
            count={arrowsPerEnd}
            value={shotNumber}
            onChange={onShotNumberChange}
            testId="analysis-shot-number"
          />
        </div>
      </div>
      {/* エンドの列がグラフより高いときは、グラフを列の高さまで伸ばす。 */}
      <div className="flex gap-2">
        <div className="flex shrink-0 flex-col items-center gap-1">
          <span className="text-muted-foreground text-xs">
            {t("analysisEnd")}
          </span>
          <NumberFilter
            label={t("analysisEnd")}
            count={totalEnds}
            value={endNumber}
            onChange={onEndNumberChange}
            testId="analysis-end"
            vertical
          />
        </div>
        {/* 上の余白は最大の棒の値と平均の線の先、下の余白は点数の行が使う。 */}
        <div className="flex min-w-0 flex-1 flex-col pt-5 pb-6 text-xs tabular-nums">
          <div className="relative min-h-40 flex-1 border-b">
            <ul className="absolute inset-0 flex">
              {columns.map((c) => (
                <li
                  key={c.scoreStr}
                  data-testid={`analysis-row-${c.scoreStr}`}
                  className="relative min-w-0 flex-1"
                >
                  {c.count > 0 && (
                    <>
                      <span
                        className="absolute inset-x-0 flex justify-center whitespace-nowrap"
                        style={{ bottom: `${(c.count / max) * 100}%` }}
                      >
                        {labelOf(c.count)}
                      </span>
                      {/* 白い帯の色でも地と見分けられるよう、縁を付ける。 */}
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-[15%] bottom-0 rounded-t-sm border border-foreground/30"
                        style={{
                          height: `${(c.count / max) * 100}%`,
                          backgroundColor: c.color,
                        }}
                      />
                    </>
                  )}
                  <span className="absolute inset-x-0 top-full pt-1 text-center">
                    {c.scoreStr}
                  </span>
                </li>
              ))}
            </ul>
            {averageColumn !== null && (
              <div
                aria-hidden="true"
                data-testid="analysis-average-line"
                className="pointer-events-none absolute -top-5 bottom-0 border-foreground border-l border-dashed"
                style={{
                  left: `${((averageColumn + 0.5) / columns.length) * 100}%`,
                }}
              />
            )}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div data-testid="analysis-total">
          <Stat label={t("analysisArrowCount")}>
            <span className="font-heading font-semibold text-lg">{total}</span>
          </Stat>
        </div>
        <div data-testid="analysis-average">
          <Stat label={t("scoreAverage")}>
            <span className="font-heading font-semibold text-lg">
              {formatAverage(statistics.average)}
            </span>
          </Stat>
        </div>
        <div data-testid="analysis-deviation">
          <Stat label={t("analysisDeviation")}>
            <span className="font-heading font-semibold text-lg">
              {statistics.deviation === null
                ? "-"
                : statistics.deviation.toFixed(2)}
            </span>
          </Stat>
        </div>
      </div>
    </div>
  );
}
