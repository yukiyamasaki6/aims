"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useRef } from "react";
import { Dialog, DialogContent, FetchState, NameEditDialog } from "@/ui";
import { useUserName, useUserNameInput } from "./use-user-name";

// 名前が要る操作のダイアログの前に、名前の設定を出す。名前が無ければ名前を決めるダイアログを先に開き(決めても元の操作は行わない)、決めたら`children`(本来のダイアログ)を描く。決めずに閉じたら`onCancel`を呼ぶ。端末に名前の写しがあれば待たない。写しが無く読み込む間は何も描かず、読めなければ再試行を出す。
export function NameFirst({
  description,
  onCancel,
  children,
}: {
  // 名前を決める理由(どの操作に要るか)。
  description: string;
  onCancel: () => void;
  // 本来のダイアログ。名前の設定だけを出すときは渡さない。
  children?: ReactNode;
}) {
  const t = useTranslations("profile");
  const { userName, failure, retry } = useUserName();
  const { validate, save } = useUserNameInput();
  const named = useRef(false);
  if (userName === undefined && failure === null) return null;
  if (userName === undefined) {
    return (
      <Dialog open onOpenChange={(open) => !open && onCancel()}>
        <DialogContent aria-label={t("setupTitle")}>
          <div className="flex flex-col gap-3">
            <FetchState view={{ status: failure ?? "error" }} onRetry={retry} />
          </div>
        </DialogContent>
      </Dialog>
    );
  }
  if (userName !== null) return children;
  return (
    <NameEditDialog
      open
      onOpenChange={(open) => {
        if (!open && !named.current) onCancel();
      }}
      title={t("setupTitle")}
      description={description}
      label={t("userName")}
      value=""
      submitLabel={t("setupSubmit")}
      validate={validate}
      onSave={async (name) => {
        const failure = await save(name);
        if (failure === null) named.current = true;
        return failure;
      }}
    />
  );
}
