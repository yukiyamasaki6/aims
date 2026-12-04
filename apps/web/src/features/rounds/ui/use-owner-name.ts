import { useTranslations } from "next-intl";
import type { RoundOwner } from "../domain/scorecard-types";
import { useRoundProcedures } from "./rounds-context";

// 所有者の表示名。名前を持たない所有者は本人だけである(所有者に加えられるのは、名前を決めたチームのメンバーだけ)。
export function useOwnerName() {
  const t = useTranslations("rounds");
  const { recordUserId } = useRoundProcedures();
  return (owner: RoundOwner | undefined) =>
    owner?.name ?? (owner?.user_id === recordUserId() ? t("selfName") : "");
}
