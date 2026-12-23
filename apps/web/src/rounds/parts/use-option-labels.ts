import { useTranslations } from "next-intl";
import {
  BOW_TYPE_OPTIONS,
  type BowTypeOption,
  CATEGORY_OPTIONS,
  type CategoryOption,
  FORMAT_OPTIONS,
  type FormatOption,
  WEATHER_OPTIONS,
  type WeatherOption,
  WIND_OPTIONS,
  type WindOption,
} from "../rules";

// 種別・弓種・区分・天気・風の表示名。値はデータベースの制約で選択肢のどれかに限られる。
// 値の型が文字列の読み手が多いため、引数は文字列のまま受け、文言の引き方で選択肢の型にする(全ての選択肢にキーがあることは、このフックのテストが確かめる)。
// 天気と風の未設定(null)の表示名は`unsetLabel`で、選択肢には含めない。
export function useOptionLabels() {
  const t = useTranslations("rounds");
  const formatLabel = (value: string) =>
    t(`formatOption.${value as FormatOption}`);
  const bowTypeLabel = (value: string) =>
    t(`bowTypeOption.${value as BowTypeOption}`);
  const categoryLabel = (value: string) =>
    t(`categoryOption.${value as CategoryOption}`);
  const weatherLabel = (value: string) =>
    t(`weatherOption.${value as WeatherOption}`);
  const windLabel = (value: string) => t(`windOption.${value as WindOption}`);
  return {
    formatLabel,
    bowTypeLabel,
    categoryLabel,
    weatherLabel,
    windLabel,
    unsetLabel: t("optionUnset"),
    formatOptions: FORMAT_OPTIONS.map((value) => ({
      value,
      label: formatLabel(value),
    })),
    bowTypeOptions: BOW_TYPE_OPTIONS.map((value) => ({
      value,
      label: bowTypeLabel(value),
    })),
    categoryOptions: CATEGORY_OPTIONS.map((value) => ({
      value,
      label: categoryLabel(value),
    })),
    weatherOptions: WEATHER_OPTIONS.map((value) => ({
      value,
      label: weatherLabel(value),
    })),
    windOptions: WIND_OPTIONS.map((value) => ({
      value,
      label: windLabel(value),
    })),
  };
}
