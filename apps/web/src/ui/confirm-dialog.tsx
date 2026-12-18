import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BusyButton } from "./busy-button";
import { Button } from "./button";
import { Dialog, DialogContent, DialogTitle } from "./dialog";

// window.confirmではブラウザ標準の素っ気ないOK/キャンセルしか出せず、何が
// 失われるかを十分に説明できないため、アプリのデザインに沿った共通コンポーネントとして用意する。
// 確認後はすぐ閉じる。操作の列に積んで完了を待たない操作に使う。
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  confirmVariant = "destructive",
  onConfirm,
  nested = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // 問いを本文の上に見出しとして出すとき(本文は、その結果の説明)。
  title?: string;
  description: string;
  confirmLabel?: string;
  // 削除など破壊的でない確認(入力の完了など)では"default"にする。
  confirmVariant?: "destructive" | "default";
  onConfirm: () => void;
  // 他のDialogの中から開かれる場合はtrueにする（距離削除確認等）。
  // 詳細はDialogContentのnestedの説明を参照。
  nested?: boolean;
}) {
  const t = useTranslations("shared");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent nested={nested}>
        <div className="flex flex-col gap-4">
          {title && (
            <DialogTitle className="font-semibold">{title}</DialogTitle>
          )}
          <p className="text-sm">{description}</p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="confirm-dialog-cancel"
              onClick={() => onOpenChange(false)}
            >
              {t("confirmCancel")}
            </Button>
            <Button
              type="button"
              variant={confirmVariant}
              data-testid="confirm-dialog-confirm"
              onClick={() => {
                onOpenChange(false);
                onConfirm();
              }}
            >
              {confirmLabel ?? t("confirmDelete")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 破壊的だが低頻度・オフライン対応が不要な操作（プリセット削除、サインアウト等）
// 向け。ConfirmDialogと異なり、確認後もリクエスト完了までダイアログを開いた
// まま待ち、失敗時はダイアログ内のボタンの下にエラーを表示して再試行できるようにする。
// 距離削除・スコア記録のようにオフラインでの動作が必要な操作には使わない
// （そちらは楽観的UI・操作の列を使う）。
// 実行中かとエラーは呼び出し側が持ち、この部品は表現だけを担う。実行中は両方のボタンを無効にする。
export function BlockingConfirmDialog({
  open,
  onOpenChange,
  description,
  confirmLabel,
  onConfirm,
  busy,
  error,
  nested = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
  // 実行中は、背景クリック・Escでは閉じさせず、ボタンを無効にする。
  busy: boolean;
  error: string | null;
  // 他のDialogの中から開かれる場合はtrueにする（設定パネルの中のサインアウト等）。
  // 詳細はDialogContentのnestedの説明を参照。
  nested?: boolean;
  // 説明とボタンの間に置く内容(選択肢など)。
  children?: ReactNode;
}) {
  const t = useTranslations("shared");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent nested={nested}>
        <div className="flex flex-col gap-4">
          <p className="text-sm">{description}</p>
          {children}
          <div className="flex justify-end gap-2">
            <BusyButton
              type="button"
              variant="outline"
              busy={busy}
              spinner={false}
              data-testid="confirm-dialog-cancel"
              onClick={() => onOpenChange(false)}
            >
              {t("confirmCancel")}
            </BusyButton>
            <BusyButton
              type="button"
              variant="destructive"
              busy={busy}
              data-testid="confirm-dialog-confirm"
              onClick={onConfirm}
            >
              {confirmLabel ?? t("confirmDelete")}
            </BusyButton>
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
