"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button, Dialog, DialogContent, Input, Select } from "@/ui";
import { useOptionLabels } from "../parts";
import {
  type RoundChanges,
  type RoundConfigErrors,
  type RoundSettings,
  roundChangesOf,
  validateRoundConfig,
} from "../rules";

// 設定の要約。実施日、種別、弓種を並べる(名前はヘッダーに出す)。
function useSummaryText(config: RoundSettings): string {
  const { formatLabel, bowTypeLabel } = useOptionLabels();
  return [
    config.roundDate,
    formatLabel(config.format),
    bowTypeLabel(config.bowType),
  ].join(" / ");
}

// 要約を載せるカードの枠。下端は合計の帯と接する継ぎ目なので、影を上と左右にだけ残す。
function SummaryCard({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-t-xl border-x border-t bg-card text-card-foreground shadow-sm [clip-path:inset(-8px_-8px_0_-8px)]">
      {children}
    </div>
  );
}

// ラウンドの設定のカード。読むだけのときは要約だけを出し、押せない。
// 編集できるときは、要約を押すと編集のダイアログを開く。`defaultExpanded`は、開いたときに最初から開くか(距離の無い入力中のラウンド)。
export function RoundConfigPanel({
  config,
  readOnly,
  defaultExpanded,
  hasUnmarkedDistances,
  onSave,
}: {
  config: RoundSettings;
  readOnly: boolean;
  defaultExpanded: boolean;
  hasUnmarkedDistances: boolean;
  onSave: (changes: RoundChanges) => void;
}) {
  const summary = useSummaryText(config);
  const [expanded, setExpanded] = useState(defaultExpanded);
  if (readOnly) {
    return (
      <SummaryCard>
        <p data-testid="round-config-summary" className="truncate p-3 text-sm">
          {summary}
        </p>
      </SummaryCard>
    );
  }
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
            initial={config}
            hasUnmarkedDistances={hasUnmarkedDistances}
            onSave={(changes) => {
              setExpanded(false);
              if (changes) onSave(changes);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function RequiredMark() {
  const t = useTranslations("rounds");
  return (
    <span className="text-destructive" aria-hidden="true">
      {t("requiredMark")}
    </span>
  );
}

// 設定の編集欄。ダイアログを開くたびに作られ、下書きと起点(開いたときの値)を、閉じるまで`initial`の変化で書き換えない。
// 保存は起点との差を渡す。差が無ければnull。
function RoundConfigForm({
  initial,
  hasUnmarkedDistances,
  onSave,
}: {
  initial: RoundSettings;
  hasUnmarkedDistances: boolean;
  onSave: (changes: RoundChanges | null) => void;
}) {
  const t = useTranslations("rounds");
  const { formatOptions, bowTypeOptions } = useOptionLabels();
  const [origin] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [fieldErrors, setFieldErrors] = useState<RoundConfigErrors>({});

  function save() {
    const validation = validateRoundConfig(draft, hasUnmarkedDistances);
    if (validation.type === "invalid") {
      setFieldErrors(validation.errors);
      return;
    }
    onSave(roundChangesOf(origin, validation.config));
  }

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
          <Select
            label={
              <>
                {t("roundConfigFormat")} <RequiredMark />
              </>
            }
            options={formatOptions}
            value={draft.format}
            onChange={(format) => setDraft((d) => ({ ...d, format }))}
            testId="round-config-format"
          />
          <Select
            label={
              <>
                {t("roundConfigBowType")} <RequiredMark />
              </>
            }
            options={bowTypeOptions}
            value={draft.bowType}
            onChange={(bowType) => setDraft((d) => ({ ...d, bowType }))}
            testId="round-config-bow-type"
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
        onClick={save}
      >
        {t("confirm")}
      </Button>
    </div>
  );
}
