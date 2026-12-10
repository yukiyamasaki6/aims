"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog } from "@/ui";
import { useRoundRecords } from "../ledger";
import type { RoundListItem } from "./card-items";

// ホームと履歴が共有する、カードからのラウンドの削除。確認すると、記録の持ち主へ削除の意図を渡し、送信を待たずに確認を閉じる。
// 削除したラウンドは、持ち主の端末の一覧(入力中と削除済み)からすぐ外れる(R-A8)。画面は一覧を描き直すだけで、自分では除かない。
export function useRoundCardDelete() {
  const t = useTranslations("rounds");
  const records = useRoundRecords();
  // 確認の対象。閉じると無くす。
  const [target, setTarget] = useState<RoundListItem | null>(null);
  return {
    requestDelete: setTarget,
    dialog: target && (
      <ConfirmDialog
        open
        onOpenChange={() => setTarget(null)}
        description={
          target.name
            ? t("roundDeleteConfirmNamed", { name: target.name })
            : t("roundDeleteConfirm")
        }
        onConfirm={() => records.remove(target.id)}
      />
    ),
  };
}
