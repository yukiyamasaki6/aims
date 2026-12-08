"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  HISTORY_SORT_DIRECTIONS,
  type HistoryInput,
} from "../domain/history-view-state";
import { NullableSelect } from "./nullable-select";

// 範囲の2つの入力の間の記号。翻訳しない装飾である。
const RANGE_SEPARATOR = "~";

type Change = (change: Partial<HistoryInput>) => void;

function DateInput({
  field,
  label,
  value,
  invalid,
  onChange,
}: {
  field: "dateFrom" | "dateTo";
  label: string;
  value: string | null;
  invalid: boolean;
  onChange: Change;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <label
        htmlFor={`history-filter-${field}`}
        className="text-muted-foreground text-xs"
      >
        {label}
      </label>
      <Input
        id={`history-filter-${field}`}
        type="date"
        data-testid={`history-filter-${field}`}
        value={value ?? ""}
        aria-invalid={invalid}
        onChange={(e) => onChange({ [field]: e.target.value || null })}
      />
    </div>
  );
}

// 期間の入力と日付順(必ず指定)、得点順(指定なしがある)。値を持たず、下書きとエラーを受けて、変更を返すだけである。
export function HistoryRangeFields({
  draft,
  dateOrderError,
  onChange,
}: {
  draft: HistoryInput;
  dateOrderError: boolean;
  onChange: Change;
}) {
  const t = useTranslations("rounds");
  const directions = HISTORY_SORT_DIRECTIONS.map((value) => ({
    value,
    label: t(`historyDateDirection.${value}`),
  }));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-1 items-end gap-2">
          <DateInput
            field="dateFrom"
            label={t("historyFilterDateFrom")}
            value={draft.dateFrom}
            invalid={dateOrderError}
            onChange={onChange}
          />
          <span aria-hidden="true" className="pb-1.5 text-muted-foreground">
            {RANGE_SEPARATOR}
          </span>
          <DateInput
            field="dateTo"
            label={t("historyFilterDateTo")}
            value={draft.dateTo}
            invalid={dateOrderError}
            onChange={onChange}
          />
        </div>
        <Select
          label={t("historyFilterDateDirection")}
          options={directions}
          value={draft.dateDirection}
          onChange={(next) => {
            const dateDirection = HISTORY_SORT_DIRECTIONS.find(
              (direction) => direction === next,
            );
            if (dateDirection) onChange({ dateDirection });
          }}
          testId="history-sort-date-direction"
          className="w-28"
        />
      </div>
      {dateOrderError && (
        <p
          role="alert"
          className="text-destructive text-sm"
          data-testid="history-filter-error-dateOrder"
        >
          {t("historyFilterDateOrderError")}
        </p>
      )}
      <div className="flex justify-end">
        <NullableSelect
          label={t("historyFilterScoreDirection")}
          options={HISTORY_SORT_DIRECTIONS.map((value) => ({
            value,
            label: t(`historyScoreDirection.${value}`),
          }))}
          value={draft.scoreDirection}
          onChange={(scoreDirection) => onChange({ scoreDirection })}
          testId="history-sort-score-direction"
          className="w-28"
        />
      </div>
    </div>
  );
}
