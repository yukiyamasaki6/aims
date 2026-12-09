"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  buildRoundUpdatedOperation,
  type RoundConfig,
  type RoundConfigErrors,
  validateRoundConfig,
} from "../domain/round-config";
import type { SyncOperation } from "../domain/sync-events";
import { useRoundProcedures } from "./rounds-context";
import { useOptionLabels } from "./use-option-labels";

function RequiredMark() {
  const t = useTranslations("rounds");
  return (
    <span className="text-destructive" aria-hidden="true">
      {t("requiredMark")}
    </span>
  );
}

// 設定の要約行の文字列。実施日、種別、弓種を並べる(名前はヘッダーに出す)。
function useSummaryText(config: RoundConfig): string {
  const { formatLabel, bowTypeLabel } = useOptionLabels();
  return [
    config.roundDate,
    formatLabel(config.format),
    bowTypeLabel(config.bowType),
  ].join(" / ");
}

// 要約を載せるカードの枠。
function SummaryCard({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-t-xl border-x border-t bg-card text-card-foreground shadow-sm [clip-path:inset(-8px_-8px_0_-8px)]">
      {children}
    </div>
  );
}

// 読むだけの設定のカード。要約だけを出し、押せない。
export function ReadOnlyRoundConfig({ config }: { config: RoundConfig }) {
  const summary = useSummaryText(config);
  return (
    <SummaryCard>
      <p data-testid="round-config-summary" className="truncate p-3 text-sm">
        {summary}
      </p>
    </SummaryCard>
  );
}

// ラウンドの設定のカード。
// 下端は合計バーと接する内部の継ぎ目のため、shadowが下方向へ滲まないよう、上・左・右にはみ出す分だけをclip-pathで残す（距離情報のトグルボタンと同じ考え方）。
// ダイアログは枠の外(Portal)に置く。
export function RoundConfigPanel({
  roundId,
  initial,
  defaultExpanded,
  hasUnmarkedDistances,
  enqueue,
}: {
  roundId: string;
  initial: RoundConfig;
  defaultExpanded: boolean;
  hasUnmarkedDistances: boolean;
  enqueue: (operation: SyncOperation) => void;
}) {
  const summary = useSummaryText(initial);
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <>
      <SummaryCard>
        <button
          type="button"
          data-testid="round-config-summary"
          onClick={() => setExpanded(true)}
          className="flex w-full items-center justify-between gap-2 rounded-t-xl p-3 text-left text-sm"
        >
          <span className="truncate">{summary}</span>
          <ChevronRight className="size-4 shrink-0" />
        </button>
      </SummaryCard>

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent>
          <RoundConfigForm
            roundId={roundId}
            initial={initial}
            hasUnmarkedDistances={hasUnmarkedDistances}
            enqueue={enqueue}
            onClose={() => setExpanded(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

// 設定の編集欄。ダイアログを開くたびに作られ、下書きと起点(開いたときの値)を、閉じるまで`initial`の変化で書き換えない。
function RoundConfigForm({
  roundId,
  initial,
  hasUnmarkedDistances,
  enqueue,
  onClose,
}: {
  roundId: string;
  initial: RoundConfig;
  hasUnmarkedDistances: boolean;
  enqueue: (operation: SyncOperation) => void;
  onClose: () => void;
}) {
  const { ids } = useRoundProcedures();
  const [origin] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [fieldErrors, setFieldErrors] = useState<RoundConfigErrors>({});

  function handleSave() {
    const validation = validateRoundConfig(draft, hasUnmarkedDistances);
    if (validation.type === "invalid") {
      setFieldErrors(validation.errors);
      return;
    }
    const operation = buildRoundUpdatedOperation(
      roundId,
      origin,
      validation.config,
      ids.next(),
    );
    onClose();
    // 変えた項目が無ければ、操作を積まない。
    if (operation) enqueue(operation);
  }

  return (
    <RoundConfigFields
      draft={draft}
      setDraft={setDraft}
      fieldErrors={fieldErrors}
      onSave={handleSave}
    />
  );
}

function RoundConfigFields({
  draft,
  setDraft,
  fieldErrors,
  onSave,
}: {
  draft: RoundConfig;
  setDraft: Dispatch<SetStateAction<RoundConfig>>;
  fieldErrors: RoundConfigErrors;
  onSave: () => void;
}) {
  const t = useTranslations("rounds");
  const { formatOptions, bowTypeOptions } = useOptionLabels();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor="round-config-date"
          className="text-muted-foreground text-xs"
        >
          {t("roundConfigDate")} <RequiredMark />
        </label>
        <Input
          id="round-config-date"
          type="date"
          data-testid="round-config-date"
          value={draft.roundDate}
          onChange={(e) =>
            setDraft((d) => ({ ...d, roundDate: e.target.value }))
          }
          aria-invalid={Boolean(fieldErrors.roundDate)}
        />
        {fieldErrors.roundDate && (
          <p className="text-destructive text-sm">
            {t(`roundConfigError.${fieldErrors.roundDate}`)}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <div className="grid grid-cols-2 gap-2">
          <RequiredSelect
            label={t("roundConfigFormat")}
            options={formatOptions}
            value={draft.format}
            testId="round-config-format"
            onChange={(format) => setDraft((d) => ({ ...d, format }))}
          />
          <RequiredSelect
            label={t("roundConfigBowType")}
            options={bowTypeOptions}
            value={draft.bowType}
            testId="round-config-bow-type"
            onChange={(bowType) => setDraft((d) => ({ ...d, bowType }))}
          />
        </div>
        {fieldErrors.format && (
          <p className="text-destructive text-sm">
            {t(`roundConfigError.${fieldErrors.format}`)}
          </p>
        )}
      </div>

      <Button
        type="button"
        className="w-full"
        data-testid="round-config-save"
        onClick={onSave}
      >
        {t("confirm")}
      </Button>
    </div>
  );
}

// 必須の選択欄(共通のSelect)。必須の印を項目名に添える。「指定なし」は持たない。
function RequiredSelect({
  label,
  options,
  value,
  testId,
  onChange,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  value: string;
  testId: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      label={
        <>
          {label} <RequiredMark />
        </>
      }
      options={options}
      value={value}
      onChange={onChange}
      testId={testId}
    />
  );
}
