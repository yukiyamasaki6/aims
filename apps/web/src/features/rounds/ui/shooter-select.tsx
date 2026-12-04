import { useTranslations } from "next-intl";
import { Select } from "@/components/ui/select";
import { SHOOTER_NUMBERS } from "../domain/shooter-numbers";
import { useShooterLabel } from "./use-shooter-label";
import type { ShotInput } from "./use-shot-input";

// 記録する射手の選択欄。テンキーのすぐ上の行の、格納(閉じる)ボタンの左に置く。見出しは出さず、読み上げの名前だけを持つ。
// 所有者には常に出し、常に射手が選ばれている。一覧の一番下の「射手を登録」は操作で、射手の選択とマスの矢を変えない。
export function ShooterSelect({
  input,
  onManage,
}: {
  input: ShotInput;
  onManage: () => void;
}) {
  const { owners, currentShooter: value } = input;
  const t = useTranslations("rounds");
  const labelOf = useShooterLabel();
  const options = SHOOTER_NUMBERS.map((number) => ({
    value: String(number),
    label: labelOf(number, owners),
  }));
  return (
    <Select
      label={t("shooterSelectLabel")}
      labelHidden
      className="flex-1"
      options={options}
      value={String(value)}
      onChange={(next) => input.handleShooterChange(Number(next))}
      testId="shooter-select"
      action={{ label: t("shooterManage"), onSelect: onManage }}
    />
  );
}
