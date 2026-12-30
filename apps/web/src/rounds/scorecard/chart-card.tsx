import { type ReactNode, useId } from "react";
import { Stat } from "./stat";

// 分析機能のカード。見出しで名前を付けた領域にし、見出しの行の右端に、その分析の操作(`control`)を置く。
// 親のグリッドの3行(見出し、図、統計)を使い、横に並んだカードと行の高さを共有する。`children`は図と統計の2要素にする。
export function ChartCard({
  title,
  control,
  children,
}: {
  title: string;
  control?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="row-span-3 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-3 rounded-xl border bg-card px-3 py-3 text-card-foreground text-sm shadow-sm"
    >
      {/* 操作の無いカードも、切り替えの高さを取り、1列でも見出しの行の高さを揃える。 */}
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 id={titleId} className="font-semibold text-base">
          {title}
        </h2>
        {control}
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

// グラフの下の統計量の3項目。`notes`は値の下の補足の行。
export function ChartStats({
  stats,
}: {
  stats: readonly {
    id: string;
    label: string;
    value: ReactNode;
    notes?: readonly string[];
  }[];
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {stats.map((stat) => (
        <div key={stat.id} data-testid={`analysis-${stat.id}`}>
          <Stat label={stat.label}>
            <span className="whitespace-nowrap font-heading font-semibold text-lg">
              {stat.value}
            </span>
            {stat.notes?.map((note) => (
              <span
                key={note}
                className="whitespace-nowrap text-muted-foreground text-xs"
              >
                {note}
              </span>
            ))}
          </Stat>
        </div>
      ))}
    </div>
  );
}
