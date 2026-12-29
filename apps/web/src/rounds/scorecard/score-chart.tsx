import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SegmentedControl } from "@/ui";
import type { scoreDistribution, scoreStatistics } from "../rules";
import { formatAverage } from "./score-colors";
import { Stat } from "./stat";
import type { AnalysisMeasure } from "./use-analysis-selection";

const MEASURES: readonly AnalysisMeasure[] = ["count", "percent"];

// 得点分布のカードの中身。見出しと値の切り替え、縦棒グラフ、射数と平均と標準偏差の順に置く。グラフは、点数の低い順(M、…、10、X)に並べ、最大の本数の棒を高さいっぱいにする。矢の絞り込みは、呼ぶ側の分析条件が持つ。
// 矢が無いときも同じ形で描き、高さを変えない。`notice`は棒の場所に重ねる理由の文。
export function ScoreChart({
  heading,
  rows,
  notice,
  total,
  measure,
  onMeasureChange,
  statistics,
}: {
  heading: ReactNode;
  // テンキーの順(中心から外へ、末尾がM)の点数ごとの本数。
  rows: ReturnType<typeof scoreDistribution>["rows"];
  notice: string | null;
  // 絞り込んだ後の矢の本数。
  total: number;
  measure: AnalysisMeasure;
  onMeasureChange: (measure: AnalysisMeasure) => void;
  statistics: ReturnType<typeof scoreStatistics>;
}) {
  const t = useTranslations("rounds");
  const columns = [...rows].reverse();
  // 矢が無いときは、棒を置かない。
  const max = Math.max(...columns.map((c) => c.count));
  // 割合は、列が狭いので「%」を付けず、数字だけにする。
  const labelOf = (count: number) =>
    String(measure === "count" ? count : Math.round((count / total) * 100));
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
      {/* 上の余白は最大の棒の値、下の余白は点数の行が使う。 */}
      <div className="pt-5 pb-6 text-xs tabular-nums">
        <div className="relative h-40 border-b">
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
          {notice && (
            <p className="absolute inset-0 flex items-center justify-center text-center text-muted-foreground text-sm">
              {notice}
            </p>
          )}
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
