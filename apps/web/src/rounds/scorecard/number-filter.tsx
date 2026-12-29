import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/ui";

const ALL = "all";

// 1からの番号を1つか、「全」(null)を選ぶ。分析の射順とエンドの絞り込みに使う。
export function NumberFilter({
  label,
  count,
  value,
  onChange,
  testId,
  vertical,
}: {
  label: string;
  // 選べる番号の最大。
  count: number;
  value: number | null;
  onChange: (value: number | null) => void;
  testId: string;
  vertical?: boolean;
}) {
  const t = useTranslations("rounds");
  return (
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
      vertical={vertical}
    />
  );
}
