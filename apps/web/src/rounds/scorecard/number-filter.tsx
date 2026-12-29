import { useTranslations } from "next-intl";
import { cn } from "@/ui";
import { toggleNumber } from "../rules";

// 1からの番号をいくつでも選ぶ。選びが空なら「全」。分析条件のエンドと射順に使う。
// 見出しの下に選択肢を1行で並べ、はみ出すと、選択肢の並びだけを横にスクロールする。
export function NumberFilter({
  label,
  count,
  values,
  onChange,
  testId,
}: {
  label: string;
  // 選べる番号の最大。
  count: number;
  values: readonly number[];
  onChange: (values: number[]) => void;
  testId: string;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="flex overflow-x-auto">
        <fieldset
          aria-label={label}
          data-testid={testId}
          className="flex shrink-0 rounded-full bg-muted p-0.5"
        >
          <NumberButton
            pressed={values.length === 0}
            onClick={() => onChange([])}
            testId={`${testId}-all`}
          >
            {t("analysisAll")}
          </NumberButton>
          {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
            <NumberButton
              key={n}
              pressed={values.includes(n)}
              onClick={() => onChange(toggleNumber(values, n))}
              testId={`${testId}-${n}`}
            >
              {n}
            </NumberButton>
          ))}
        </fieldset>
      </div>
    </div>
  );
}

function NumberButton({
  pressed,
  onClick,
  testId,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  testId: string;
  children: string | number;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "h-7 min-w-8.5 cursor-pointer rounded-full px-2.5 text-muted-foreground text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
        pressed && "bg-foreground/10 text-foreground",
      )}
    >
      {children}
    </button>
  );
}
