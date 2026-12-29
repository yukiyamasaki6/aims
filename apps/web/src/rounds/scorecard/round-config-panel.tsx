"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button, cn, Dialog, DialogContent, Input, Select } from "@/ui";
import { useOptionLabels, WeatherIcon, WindIcon } from "../parts";
import {
  NAME_MAX_LENGTH,
  type RoundChanges,
  type RoundConfig,
  type RoundConfigErrors,
  roundChangesOf,
  validateRoundConfig,
} from "../rules";

// 天気か風のタグ。種別・弓種のタグ(`round-cards.tsx`)と同じ`rounded bg-muted`で、絵は装飾にし、項目名は読み上げだけに出す。
function ConditionTag({
  hiddenPrefix,
  icon,
  label,
}: {
  hiddenPrefix: string;
  icon: ReactNode;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-xs">
      {icon}
      <span className="sr-only">{hiddenPrefix}</span>
      {label}
    </span>
  );
}

// 設定の要約。ラウンド名(空なら行を置かない。長い名前は省略する)、実施日・区分・種別・弓種の文字(項目ごとに空白(gap)で区切り、幅が足りなければ項目の間で折り返す)、設定のある天気と風のタグ(未設定は出さない)の順に並べる。
// タグが無いときは文字の上下に余白を足し、タグがあるときとカードの高さをそろえて上下中央に置く。
function SummaryLines({ config }: { config: RoundConfig }) {
  const t = useTranslations("rounds");
  const { formatLabel, bowTypeLabel, categoryLabel, weatherLabel, windLabel } =
    useOptionLabels();
  const { weather, wind } = config;
  const hasTags = weather !== null || wind !== null;
  return (
    <span className="flex min-w-0 flex-1 flex-col break-words">
      {/* タグが無いときは、タグの行の高さ(h-6)の半分ずつを文字の上下に足し、タグがあるときとカードの高さを同じにして、文字を上下中央に置く。 */}
      <span className={cn("flex flex-col", hasTags ? undefined : "py-3")}>
        {config.name && (
          <span className="truncate font-semibold">{config.name}</span>
        )}
        <span className="flex flex-wrap gap-x-2">
          {[
            config.roundDate,
            categoryLabel(config.category),
            formatLabel(config.format),
            bowTypeLabel(config.bowType),
          ].map((item) => (
            <span key={item}>{item}</span>
          ))}
        </span>
      </span>
      {/* 天気と風は設定があるものだけ、文字の下の行にタグで並べる。タグ内は折り返さず、2つが1行に収まらないときだけ、タグ単位で次の行へ送る。 */}
      {hasTags && (
        <span className="flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-1">
          {weather !== null && (
            <ConditionTag
              hiddenPrefix={t("roundConfigWeatherItem")}
              icon={<WeatherIcon value={weather} />}
              label={weatherLabel(weather)}
            />
          )}
          {wind !== null && (
            <ConditionTag
              hiddenPrefix={t("roundConfigWindItem")}
              icon={<WindIcon value={wind} />}
              label={windLabel(wind)}
            />
          )}
        </span>
      )}
    </span>
  );
}

// 天気と風の選択欄の「未設定」の値。選択肢の値(文字列)と重ならない。
const UNSET = "unset";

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
  config: RoundConfig;
  readOnly: boolean;
  defaultExpanded: boolean;
  hasUnmarkedDistances: boolean;
  onSave: (changes: RoundChanges) => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  if (readOnly) {
    return (
      <SummaryCard>
        <p data-testid="round-config-summary" className="p-3 text-sm">
          <SummaryLines config={config} />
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
          <SummaryLines config={config} />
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
  initial: RoundConfig;
  hasUnmarkedDistances: boolean;
  onSave: (changes: RoundChanges | null) => void;
}) {
  const t = useTranslations("rounds");
  const {
    formatOptions,
    bowTypeOptions,
    categoryOptions,
    weatherOptions,
    windOptions,
    unsetLabel,
  } = useOptionLabels();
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
          htmlFor="round-config-name"
          className="text-muted-foreground text-xs"
        >
          {t("roundName")}
        </label>
        <Input
          id="round-config-name"
          data-testid="round-config-name"
          value={draft.name}
          maxLength={NAME_MAX_LENGTH}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
        />
      </div>
      <div className="grid grid-cols-2 items-start gap-2">
        <div className="flex min-w-0 flex-col gap-1">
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
        <Select
          label={
            <>
              {t("roundConfigCategory")} <RequiredMark />
            </>
          }
          options={categoryOptions}
          value={draft.category}
          onChange={(category) => setDraft((d) => ({ ...d, category }))}
          testId="round-config-category"
        />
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
      <div className="grid grid-cols-2 gap-2">
        <Select
          label={t("roundConfigWeather")}
          options={[
            { value: UNSET, label: unsetLabel },
            ...weatherOptions.map((o) => ({
              ...o,
              icon: <WeatherIcon value={o.value} />,
            })),
          ]}
          value={draft.weather ?? UNSET}
          onChange={(weather) =>
            setDraft((d) => ({
              ...d,
              weather: weather === UNSET ? null : weather,
            }))
          }
          testId="round-config-weather"
        />
        <Select
          label={t("roundConfigWind")}
          options={[
            { value: UNSET, label: unsetLabel },
            ...windOptions.map((o) => ({
              ...o,
              icon: <WindIcon value={o.value} />,
            })),
          ]}
          value={draft.wind ?? UNSET}
          onChange={(wind) =>
            setDraft((d) => ({ ...d, wind: wind === UNSET ? null : wind }))
          }
          testId="round-config-wind"
        />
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
