import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { CSSProperties } from "react";
import { cn } from "./cn";

type SegmentedOption<V extends string> = { value: V; label: string };

// 選択肢を並べて常に見せる単一選択。両端が半円の容器の中に、選択肢が等幅で並び、選択中は一回り小さい丸めた背景(指標)で浮かぶ(選択していないものは背景なしの文字)。指標は選択肢とは別の1つで、選択を切り替えると、動きを減らす設定でなければ、前の選択肢から移動する。名前は読み上げ用で画面に出さない。`vertical`は縦に並べる。値の状態は使う側が持つ。
function SegmentedControl<V extends string>({
  label,
  options,
  value,
  onChange,
  testId,
  vertical = false,
}: {
  label: string;
  options: readonly SegmentedOption<V>[];
  value: V;
  onChange: (value: V) => void;
  testId?: string;
  vertical?: boolean;
}) {
  const selected = options.findIndex((option) => option.value === value);
  const indicatorStyle = {
    "--segment-count": options.length,
    "--segment-index": selected,
  } as CSSProperties;
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => onChange(next as V)}
      data-testid={testId}
      className={cn(
        "relative inline-grid rounded-full bg-muted p-0.5",
        vertical ? "auto-rows-fr grid-flow-row" : "auto-cols-fr grid-flow-col",
      )}
    >
      <span
        aria-hidden="true"
        style={indicatorStyle}
        className={cn(
          "pointer-events-none absolute top-0.5 left-0.5 rounded-full bg-background shadow-sm transition-transform duration-200 motion-reduce:transition-none",
          vertical
            ? "right-0.5 h-[calc((100%-0.25rem)/var(--segment-count))] translate-y-[calc(var(--segment-index)*100%)]"
            : "bottom-0.5 w-[calc((100%-0.25rem)/var(--segment-count))] translate-x-[calc(var(--segment-index)*100%)]",
        )}
      />
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          data-testid={testId ? `${testId}-${option.value}` : undefined}
          className="relative z-10 inline-flex h-7 cursor-pointer items-center justify-center whitespace-nowrap rounded-full px-2.5 text-muted-foreground text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:text-foreground"
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

export { SegmentedControl };
