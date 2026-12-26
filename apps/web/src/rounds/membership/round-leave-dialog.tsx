"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { BlockingConfirmDialog } from "@/ui";
import type { AfterLeave } from "./membership";
import { useRoundLeave } from "./use-member-operations";

// ラウンドから外れる確認のダイアログ(詳細とカードで共通)。開いている間だけ描き、閉じると`onClose`を呼ぶ(呼んだ画面が描くのをやめる)。
// 外れられなかった内容はダイアログの中に示し、記録を複製するかは有効を既定とする。どちらも、開くたびに作り直すので、閉じるときに戻す処理は持たない。
// `onConfirm`は、確定を押した時点(送る前)に呼び、外れた後の動きを受け取る(詳細なら複製先か遷移元への移動)。画面を移す操作の始まりを、押した時点にするためである。外れた後は、動きが済むまで処理中のままにする。
export function RoundLeaveDialog({
  onClose,
  roundId,
  onConfirm,
}: {
  onClose: () => void;
  roundId: string;
  onConfirm: () => AfterLeave;
}) {
  const t = useTranslations("rounds");
  const { pending, failure, leave } = useRoundLeave(roundId, onConfirm);
  const [keepCopy, setKeepCopy] = useState(true);
  const noteId = useId();
  return (
    <BlockingConfirmDialog
      open
      onOpenChange={onClose}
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

// ホームと履歴が共有する、カードからラウンドを外れる確認。外れたら確認を閉じて一覧に留まり、`onLeft`があれば呼ぶ。画面を移さないので、待っている移動はやめない。
export function useRoundCardLeave(onLeft?: (roundId: string) => void) {
  // 確認の対象。閉じると無くし、開くたびに確認の中身を作り直す。
  const [roundId, setRoundId] = useState<string | null>(null);
  return {
    requestLeave: ({ id }: { id: string }) => setRoundId(id),
    dialog: roundId && (
      <RoundLeaveDialog
        roundId={roundId}
        onClose={() => setRoundId(null)}
        onConfirm={() => () => {
          setRoundId(null);
          onLeft?.(roundId);
        }}
      />
    ),
  };
}
