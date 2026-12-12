"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { BlockingConfirmDialog } from "@/ui";
import { useRoundLeave } from "./use-member-operations";

// ラウンドから外れる確認のダイアログ(詳細とカードで共通)。外れられなかった内容はダイアログの中に示し、閉じると消す。開く操作は持たず、閉じたときに`onClose`を呼ぶ。
// 記録を複製するかは、開くたびに有効を既定とする。
// `onLeft`は、外れた後の動きで、呼んだ画面が渡す(詳細なら複製先か遷移元への移動)。外れた後は、動きが済むまで処理中のままにする。
export function RoundLeaveDialog({
  open,
  onClose,
  roundId,
  onLeft,
}: {
  open: boolean;
  onClose: () => void;
  roundId: string;
  onLeft: (newRoundId: string | null) => void;
}) {
  const t = useTranslations("rounds");
  const { pending, failure, clearFailure, leave } = useRoundLeave(
    roundId,
    onLeft,
  );
  const [keepCopy, setKeepCopy] = useState(true);
  const noteId = useId();
  return (
    <BlockingConfirmDialog
      open={open}
      onOpenChange={() => {
        onClose();
        clearFailure();
        setKeepCopy(true);
      }}
      description={t("membersLeaveConfirm")}
      confirmLabel={t("membersLeaveSubmit")}
      busy={pending !== null}
      error={failure ? t(`membersFailure.${failure}`) : null}
      onConfirm={() => void leave(keepCopy)}
    >
      <div className="flex flex-col gap-1 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={keepCopy}
            disabled={pending !== null}
            onChange={(event) => setKeepCopy(event.target.checked)}
            aria-describedby={noteId}
            className="size-4 shrink-0 accent-primary"
          />
          {t("membersLeaveKeepCopy")}
        </label>
        <p id={noteId} className="pl-6 text-muted-foreground">
          {t("membersLeaveKeepCopyNote")}
        </p>
      </div>
    </BlockingConfirmDialog>
  );
}

// ホームと履歴が共有する、カードからラウンドを外れる確認。外れたら確認を閉じて一覧に留まり、`onLeft`があれば呼ぶ。
export function useRoundCardLeave(onLeft?: (roundId: string) => void) {
  // 確認の対象。閉じると無くし、開くたびに確認の中身を作り直す。
  const [roundId, setRoundId] = useState<string | null>(null);
  return {
    requestLeave: ({ id }: { id: string }) => setRoundId(id),
    dialog: roundId && (
      <RoundLeaveDialog
        key={roundId}
        roundId={roundId}
        open
        onClose={() => setRoundId(null)}
        onLeft={() => {
          setRoundId(null);
          onLeft?.(roundId);
        }}
      />
    ),
  };
}
