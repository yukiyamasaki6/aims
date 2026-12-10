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

// 期間の入力(1行)と、日付順(必ず指定)・得点順(指定なしがある)の2つの順序(1行に2つ並べる)。値を持たず、下書きとエラーを受けて、変更を返すだけである。
// 2つの行をフォームの行として返し、行の間隔はフォームの他の行と同じにする(期間の誤りの文言は期間の行に付ける)。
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
    <>
      <div className="flex flex-col gap-2">
        <div className="flex items-end gap-2">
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
        {dateOrderError && (
          <p
            role="alert"
            className="text-destructive text-sm"
            data-testid="history-filter-error-dateOrder"
          >
            {t("historyFilterDateOrderError")}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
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
        />
        <NullableSelect
          label={t("historyFilterScoreDirection")}
          options={HISTORY_SORT_DIRECTIONS.map((value) => ({
            value,
            label: t(`historyScoreDirection.${value}`),
          }))}
          value={draft.scoreDirection}
          onChange={(scoreDirection) => onChange({ scoreDirection })}
          testId="history-sort-score-direction"
        />
      </div>
    </>
  );
}
