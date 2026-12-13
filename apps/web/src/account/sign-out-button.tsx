"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { AuthFailureKind, Session } from "@/session";
import { BlockingConfirmDialog, Button, useOperation } from "@/ui";
import { useAuthTexts } from "./use-auth-texts";

// サインアウトのボタンと確認ダイアログ。実行中の表示と、失敗の表示と再試行を担う。実行中は、確認ダイアログが確認を押せなくする。
// 確認ダイアログは設定パネルのダイアログの中で開く入れ子のダイアログで、Escと外側の押下は確認ダイアログだけを閉じる。
// 完了後の遷移は行わない(手続きが行う)。
export function SignOutButton({ signOut }: { signOut: Session["signOut"] }) {
  const t = useTranslations("auth");
  const [open, setOpen] = useState(false);
  const operation = useOperation<true, AuthFailureKind>();
  const texts = useAuthTexts();

  // 成功は、遷移で画面ごと捨てられるため、遷移まで処理中を保つ。失敗のときだけ処理中を解いて理由を示す。
  const handleConfirm = () =>
    operation.run(
      true,
      signOut,
      (failure) => failure?.kind ?? null,
      (failure) => failure === null,
    );

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="row"
        onClick={() => setOpen(true)}
      >
        {t("signOut")}
      </Button>
      <BlockingConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          operation.setFailure(null);
        }}
        description={t("signOutConfirm")}
        confirmLabel={t("signOutConfirmLabel")}
        onConfirm={handleConfirm}
        busy={operation.pending !== null}
        error={texts.failure(operation.failure)}
        nested
      />
    </>
  );
}
