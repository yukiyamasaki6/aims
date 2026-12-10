"use client";

import { useTranslations } from "next-intl";
import { useRoundRecords } from "../ledger";
import type { RoundOwner } from "../rules";

// 所有者の表示名。名前を持たない所有者は本人だけである(所有者に加えられるのは、名前を決めたチームのメンバーだけ)。本人は「自分」と表示する。
export function useOwnerName() {
  const t = useTranslations("rounds");
  const records = useRoundRecords();
  return (owner: RoundOwner | undefined) =>
    owner?.name ?? (owner?.user_id === records.user() ? t("selfName") : "");
}
