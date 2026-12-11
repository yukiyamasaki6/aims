"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { AuthFailureKind, Session } from "@/session";
import { BlockingConfirmDialog, Button } from "@/ui";
import { useAuthTexts } from "./use-auth-texts";

// サインアウトのボタンと確認ダイアログ。実行中の表示と、失敗の表示と再試行を担う。実行中は、確認ダイアログが確認を押せなくする。
// 確認ダイアログは設定パネルのダイアログの中で開く入れ子のダイアログで、Escと外側の押下は確認ダイアログだけを閉じる。
// 完了後の遷移は行わない(手続きが行う)。
export function SignOutButton({ signOut }: { signOut: Session["signOut"] }) {
  const t = useTranslations("auth");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthFailureKind | null>(null);
  const texts = useAuthTexts();

  async function handleConfirm() {
    setBusy(true);
    setError(null);
    const failure = await signOut();
    // 失敗のときだけ、実行中の表示を解いて理由を示す。完了は遷移で画面ごと捨てられるため、遷移まで実行中の表示を保つ。
    if (failure) {
      setBusy(false);
      setError(failure.kind);
    }
  }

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
          setError(null);
        }}
        description={t("signOutConfirm")}
        confirmLabel={t("signOutConfirmLabel")}
        onConfirm={handleConfirm}
        busy={busy}
        error={texts.failure(error)}
        nested
      />
    </>
  );
}
