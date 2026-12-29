import { useTranslations } from "next-intl";
import { useOwnerName } from "../membership";
import type { RoundOwner } from "../rules";

// 射手の番号の表示名。番号を持つ所有者がいれば名前を添える。
export function useShooterLabel(owners: readonly RoundOwner[]) {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
  return (shooterNumber: number) => {
    const number = String(shooterNumber);
    const name = nameOf(owners.find((o) => o.shooter_number === shooterNumber));
    return name === ""
      ? t("shooterLabel", { number })
      : t("shooterLabelNamed", { number, name });
  };
}
