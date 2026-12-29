import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/ui";

const ALL = "all";

// 1からの番号を1つか、「全」(null)を選ぶ。分析条件のエンドと射順に使う。
// 見出しの下に選択肢を1行で並べ、はみ出すと、選択肢の並びだけを横にスクロールする。
export function NumberFilter({
  label,
  count,
  value,
  onChange,
  testId,
}: {
  label: string;
  // 選べる番号の最大。
  count: number;
  value: number | null;
  onChange: (value: number | null) => void;
  testId: string;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="flex overflow-x-auto">
        {/* 縮めると選択肢が潰れるので、並びの幅を保つ。 */}
        <div className="flex shrink-0">
          <SegmentedControl
            label={label}
            options={[
              { value: ALL, label: t("analysisAll") },
              ...Array.from({ length: count }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              })),
            ]}
            value={value === null ? ALL : String(value)}
            onChange={(next) => onChange(next === ALL ? null : Number(next))}
            testId={testId}
          />
        </div>
      </div>
    </div>
  );
}
