import { useTranslations } from "next-intl";
import { useOptionLabels, WeatherIcon, WindIcon } from "@/rounds";
import { NullableSelect } from "@/ui";
import type { HistoryInput } from "./input";

type Change = (change: Partial<HistoryInput>) => void;

// 区分の選択。種別・弓種の1つ分の幅で、幅いっぱいに広げない。
export function CategoryField({
  draft,
  onChange,
}: {
  draft: HistoryInput;
  onChange: Change;
}) {
  const t = useTranslations("rounds");
  const { categoryOptions } = useOptionLabels();
  return (
    <div className="grid grid-cols-2 gap-2">
      <NullableSelect
        noneLabel={t("historyFilterNone")}
        label={t("roundConfigCategory")}
        options={categoryOptions}
        value={draft.category}
        onChange={(category) => onChange({ category })}
        testId="history-filter-category"
      />
    </div>
  );
}

// 種別と弓種の選択。
export function FormatAndBowType({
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
        noneLabel={t("historyFilterNone")}
        label={t("roundConfigFormat")}
        options={formatOptions}
        value={draft.format}
        onChange={(format) => onChange({ format })}
        testId="history-filter-format"
      />
      <NullableSelect
        noneLabel={t("historyFilterNone")}
        label={t("roundConfigBowType")}
        options={bowTypeOptions}
        value={draft.bowType}
        onChange={(bowType) => onChange({ bowType })}
        testId="history-filter-bow-type"
      />
    </div>
  );
}

// 天気と風の選択。選択肢の文言の前に、詳細の編集のダイアログと同じ絵を添える。「未設定」の選択肢は置かない。
export function WeatherAndWind({
  draft,
  onChange,
}: {
  draft: HistoryInput;
  onChange: Change;
}) {
  const t = useTranslations("rounds");
  const { weatherOptions, windOptions } = useOptionLabels();
  return (
    <div className="grid grid-cols-2 gap-2">
      <NullableSelect
        noneLabel={t("historyFilterNone")}
        label={t("roundConfigWeather")}
        options={weatherOptions.map((o) => ({
          ...o,
          icon: <WeatherIcon value={o.value} />,
        }))}
        value={draft.weather}
        onChange={(weather) => onChange({ weather })}
        testId="history-filter-weather"
      />
      <NullableSelect
        noneLabel={t("historyFilterNone")}
        label={t("roundConfigWind")}
        options={windOptions.map((o) => ({
          ...o,
          icon: <WindIcon value={o.value} />,
        }))}
        value={draft.wind}
        onChange={(wind) => onChange({ wind })}
        testId="history-filter-wind"
      />
    </div>
  );
}
