"use client";

import { Eraser } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cn } from "@/lib/utils";
import type { HistoryPeople } from "../domain/history-people";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
  type HistoryUnit,
  historyInputErrorsOf,
  NO_HISTORY_INPUT_ERRORS,
} from "../domain/history-view-state";
import {
  HistoryDistanceList,
  HistoryDistanceSelect,
} from "./history-distance-fields";
import { HistoryOwnerFields } from "./history-owner-checklist";
import { HistoryRangeFields } from "./history-range-fields";
import { NullableSelect } from "./nullable-select";
import { useOptionLabels } from "./use-option-labels";

type Change = (change: Partial<HistoryInput>) => void;

// 種別と弓種の選択。
function FormatAndBowType({
  draft,
  onChange,
}: {
  draft: HistoryInput;
  onChange: Change;
}) {
  const t = useTranslations("rounds");
  const { formatOptions, bowTypeOptions } = useOptionLabels();
  return (
    <div className="grid grid-cols-2 gap-2">
      <NullableSelect
        label={t("roundConfigFormat")}
        options={formatOptions}
        value={draft.format}
        onChange={(format) => onChange({ format })}
        testId="history-filter-format"
      />
      <NullableSelect
        label={t("roundConfigBowType")}
        options={bowTypeOptions}
        value={draft.bowType}
        onChange={(bowType) => onChange({ bowType })}
        testId="history-filter-bow-type"
      />
    </div>
  );
}

function useFilterDraft(
  input: HistoryInput,
  onApply: (input: HistoryInput) => void,
) {
  const [draft, setDraft] = useState(input);
  const [errors, setErrors] = useState(NO_HISTORY_INPUT_ERRORS);
  const change: Change = (patch) =>
    setDraft((current) => ({ ...current, ...patch }));

  function apply() {
    const found = historyInputErrorsOf(draft);
    setErrors(found);
    if (!found.dateOrder && !found.ownersEmpty) onApply(draft);
  }

  const reset = () => {
    setDraft(DEFAULT_HISTORY_INPUT);
    setErrors(NO_HISTORY_INPUT_ERRORS);
  };
  return { draft, errors, change, apply, reset };
}

// 表示単位の切り替え。選択肢と単位の値の写しは、ここ1か所に置く。
function UnitToggle({
  unit,
  onChange,
}: {
  unit: HistoryUnit;
  onChange: (unit: HistoryUnit) => void;
}) {
  const t = useTranslations("rounds");
  const options: { value: HistoryUnit; label: string }[] = [
    { value: "round", label: t("historyUnitRound") },
    { value: "distance", label: t("historyUnitDistance") },
  ];
  return (
    <SegmentedControl
      label={t("historyUnitLabel")}
      options={options}
      value={unit}
      onChange={(next) => {
        const found = options.find((option) => option.value === next);
        if (found) onChange(found.value);
      }}
      testId="history-unit"
    />
  );
}

// 先頭の行(スクロールしない)。表示単位の切り替えを行の中央に、リセット(消しゴム)を右端に置く。左右の空きは同じ基準の幅から広がり、行に余裕があれば切り替えが中央に来る。狭いときは左の空きが縮む。
function FilterHeaderRow({
  unit,
  onUnitChange,
}: {
  unit: HistoryUnit;
  onUnitChange: (unit: HistoryUnit) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="flex shrink-0 items-center gap-2 p-3">
      <div className="min-w-0 flex-1 basis-0" />
      <UnitToggle unit={unit} onChange={onUnitChange} />
      <div className="flex min-w-8 flex-1 basis-0 justify-end">
        <button
          type="reset"
          data-testid="history-controls-reset"
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "size-8 shrink-0 px-0",
          )}
        >
          <Eraser aria-hidden="true" className="size-5" />
          <span className="sr-only">{t("historyControlsReset")}</span>
        </button>
      </div>
    </div>
  );
}

// 下部の行(スクロールしない)。検索だけを置く。
function FilterActionRow() {
  const t = useTranslations("rounds");
  return (
    <div className="flex shrink-0 items-center p-3">
      <button
        type="submit"
        data-testid="history-controls-apply"
        className={cn(buttonVariants(), "w-full")}
      >
        {t("historyControlsApply")}
      </button>
    </div>
  );
}

// 開くたびに作り直す、下書きと検証を持つ単一フォーム。people は「チーム」「ユーザー」の選択肢で、持っていない間はnull。input は適用済みの条件で、下書きの元になる。上から、表示単位の切り替えとリセットの行(スクロールしない)、入力欄(スクロールする)、検索の行(スクロールしない)。
export function HistoryFilterForm({
  input,
  people,
  onApply,
}: {
  input: HistoryInput;
  people: HistoryPeople | null;
  onApply: (input: HistoryInput) => void;
}) {
  const { draft, errors, change, apply, reset } = useFilterDraft(
    input,
    onApply,
  );

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      data-testid="history-controls"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      onReset={(event) => {
        event.preventDefault();
        reset();
      }}
    >
      <FilterHeaderRow
        unit={draft.unit}
        onUnitChange={(unit) => change({ unit })}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <HistoryOwnerFields
          people={people}
          teamId={draft.teamId}
          ownerIds={draft.ownerIds}
          error={errors.ownersEmpty}
          onChange={change}
        />
        <HistoryRangeFields
          draft={draft}
          dateOrderError={errors.dateOrder}
          onChange={change}
        />
        <FormatAndBowType draft={draft} onChange={change} />
        {draft.unit === "distance" ? (
          <HistoryDistanceSelect
            row={draft.distanceRow}
            filter={draft}
            onChange={(distanceRow) => change({ distanceRow })}
          />
        ) : (
          <HistoryDistanceList
            rows={draft.distances}
            filter={draft}
            onChange={(distances) => change({ distances })}
          />
        )}
      </div>
      <FilterActionRow />
    </form>
  );
}
