import { useTranslations } from "next-intl";
import { useState } from "react";
import { BlockingConfirmDialog } from "@/components/ui/confirm-dialog";
import { useRoundLeave } from "./use-round-members";

// ラウンドから抜ける確認のダイアログ。抜けられなかった内容はダイアログの中に示す。
export function RoundLeaveDialog({
  open,
  onOpenChange,
  roundId,
  onLeft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roundId: string;
  // 一覧から開いたときに渡す。抜けた後に移らない。
  onLeft?: () => void;
}) {
  const t = useTranslations("rounds");
  const { pending, failure, clearFailure, leave } = useRoundLeave(
    roundId,
    onLeft,
  );
  return (
    <BlockingConfirmDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) clearFailure();
      }}
      description={t("membersLeaveConfirm")}
      confirmLabel={t("membersLeaveSubmit")}
      busy={pending !== null}
      error={failure ? t(`membersFailure.${failure}`) : null}
      onConfirm={() => void leave()}
    />
  );
}

// ホームと点数一覧が共有する、カードからラウンドを抜ける確認。抜けたら確認を閉じ、`onLeft`を呼ぶ。
export function useRoundCardLeave(onLeft: (roundId: string) => void) {
  // 確認の対象。開くたびに`opened`を進め、確認の中身を作り直す。閉じた後も、閉じる表示のために残す。
  const [target, setTarget] = useState<{
    roundId: string;
    open: boolean;
    opened: number;
  } | null>(null);
  const setOpen = (open: boolean) =>
    setTarget((prev) => prev && { ...prev, open });
  return {
    requestLeave: ({ id }: { id: string }) =>
      setTarget((prev) => ({
        roundId: id,
        open: true,
        opened: (prev?.opened ?? 0) + 1,
      })),
    dialog: target && (
      <RoundLeaveDialog
        key={target.opened}
        roundId={target.roundId}
        open={target.open}
        onOpenChange={setOpen}
        onLeft={() => {
          setOpen(false);
          onLeft(target.roundId);
        }}
      />
    ),
  };
}
