import { useTranslations } from "next-intl";
import type { RoundOwner } from "../domain/scorecard-types";
import { useOwnerName } from "./use-owner-name";

// 射手の番号の表示。「射手N」で表し、番号を持つ所有者がいれば名前を併せる。名前を持たない本人は「自分」を併せる。
export function useShooterLabel() {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
  return (shooterNumber: number, owners: readonly RoundOwner[]) => {
    const number = String(shooterNumber);
    const name = nameOf(owners.find((o) => o.shooter_number === shooterNumber));
    return name === ""
      ? t("shooterLabel", { number })
      : t("shooterLabelNamed", { number, name });
  };
}
