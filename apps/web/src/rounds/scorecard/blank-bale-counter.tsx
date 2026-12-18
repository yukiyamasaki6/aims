"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/ui";
import { validateArrowCountInput } from "../rules";
import { CountField } from "./count-field";
import { ARROW_COUNT_STEPS, steppedArrowCount } from "./count-input";

// 近射の射数のカウンター。設定のカードの下に継ぎ目なく続け(-mt-6で親の間隔を打ち消す)、射数の欄(その場で打つ)を中央に大きく置き、射数を増減するボタンを添える。
// ボタンは押すたびに、増減した後の値を1つの操作として渡す。0と上限で止まり、値が変わらなければ渡さない。読むだけのときは、どちらも操作できない。
export function BlankBaleCounter({
  arrowCount,
  readOnly,
  onChange,
}: {
  arrowCount: number;
  readOnly: boolean;
  onChange: (arrowCount: number) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div
      data-testid="blank-bale-counter"
      className="-mt-6 flex flex-col gap-4 rounded-b-xl border bg-card px-3 py-4 text-card-foreground shadow-sm [clip-path:inset(0_-8px_-8px_-8px)]"
    >
      <CountField
        id="arrow-count"
        label={t("arrowCount")}
        value={arrowCount}
        validate={validateArrowCountInput}
        disabled={readOnly}
        onCommit={onChange}
      />
      {!readOnly && (
        <div className="grid grid-cols-4 gap-2">
          {ARROW_COUNT_STEPS.map((step) => (
            <Button
              key={step}
              type="button"
              variant="outline"
              size="lg"
              data-testid={`arrow-count-step-${step}`}
              className="h-12 text-base tabular-nums"
              onClick={() => {
                const next = steppedArrowCount(arrowCount, step);
                if (next !== null) onChange(next);
              }}
            >
              {step < 0
                ? t("arrowCountDecrease", { count: String(-step) })
                : t("arrowCountIncrease", { count: String(step) })}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
