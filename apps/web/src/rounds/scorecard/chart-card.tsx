import { type ReactNode, useId } from "react";
import { SegmentedControl } from "@/ui";
import { Stat } from "./stat";

// 分析機能のカード。見出しで名前を付けた領域にし、見出しの行の右端に、その分析の値の切り替えを置く。
export function ChartCard<V extends string>({
  title,
  measureLabel,
  measures,
  measure,
  onMeasureChange,
  measureTestId,
  children,
}: {
  title: string;
  measureLabel: string;
  measures: readonly { value: V; label: string }[];
  measure: V;
  onMeasureChange: (measure: V) => void;
  measureTestId: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border bg-card px-3 py-3 text-card-foreground text-sm shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={titleId} className="font-semibold text-base">
          {title}
        </h2>
        <SegmentedControl
          label={measureLabel}
          options={measures}
          value={measure}
          onChange={onMeasureChange}
          testId={measureTestId}
        />
      </div>
      {children}
    </section>
  );
}

// グラフの場所に重ねる、表示するものが無い理由の文。
export function ChartNotice({ children }: { children: ReactNode }) {
  return (
    <p className="absolute inset-0 flex items-center justify-center text-center text-muted-foreground text-sm">
      {children}
    </p>
  );
}

// グラフの下の統計量の3項目。
export function ChartStats({
  stats,
}: {
  stats: readonly { id: string; label: string; value: ReactNode }[];
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {stats.map((stat) => (
        <div key={stat.id} data-testid={`analysis-${stat.id}`}>
          <Stat label={stat.label}>
            <span className="font-heading font-semibold text-lg">
              {stat.value}
            </span>
          </Stat>
        </div>
      ))}
    </div>
  );
}
