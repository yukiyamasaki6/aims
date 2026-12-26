"use client";

import { Eraser } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { PeopleTeam } from "@/teams";
import { buttonVariants, cn, SegmentedControl } from "@/ui";
import {
  CategoryField,
  FormatAndBowType,
  WeatherAndWind,
} from "./history-condition-fields";
import {
  HistoryDistanceList,
  HistoryDistanceSelect,
} from "./history-distance-fields";
import { HistoryOwnerFields } from "./history-owner-fields";
import { HistoryRangeFields, HistorySortFields } from "./history-range-fields";
import {
  DEFAULT_HISTORY_INPUT,
  type HistoryInput,
  type HistoryUnit,
  historyInputErrorsOf,
  NO_HISTORY_INPUT_ERRORS,
} from "./input";

type Change = (change: Partial<HistoryInput>) => void;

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
      onChange={onChange}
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
          aria-label={t("historyControlsReset")}
          data-testid="history-controls-reset"
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "size-8 shrink-0 px-0",
          )}
        >
          <Eraser aria-hidden="true" className="size-5" />
        </button>
      </div>
    </div>
  );
}

// グループの間の薄い灰色の線。
function GroupDivider() {
  return <hr className="border-border" />;
}

// 中央にラベルを置き、左右に線が伸びる区切り。ラベルは見出しではなく、文字として読み上げられる。
function LabeledDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2">
      <hr className="flex-1 border-border" />
      <span className="text-muted-foreground text-xs">{label}</span>
      <hr className="flex-1 border-border" />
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

// 開くたびに作り直す、下書きと検証を持つ単一フォーム。teams は「チーム」「ユーザー」の選択肢の所属するチームで、まだ読めていなければnull。input は適用済みの条件で、下書きの元になる。上から、表示単位の切り替えとリセットの行(スクロールしない)、入力欄(スクロールする。並べ替え、絞り込み、詳細条件の3つのグループを、薄い灰色の線で区切る)、検索の行(スクロールしない)。
export function HistoryFilterForm({
  input,
  teams,
  onApply,
}: {
  input: HistoryInput;
  teams: PeopleTeam[] | null;
  onApply: (input: HistoryInput) => void;
}) {
  const t = useTranslations("rounds");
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
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <HistorySortFields draft={draft} onChange={change} />
        <GroupDivider />
        <HistoryOwnerFields
          teams={teams}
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
        <CategoryField draft={draft} onChange={change} />
        <LabeledDivider label={t("historyFilterGroupDetail")} />
        <WeatherAndWind draft={draft} onChange={change} />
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
