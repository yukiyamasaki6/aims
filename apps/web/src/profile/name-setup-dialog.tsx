"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useRef } from "react";
import {
  cn,
  Dialog,
  DialogContent,
  DialogTitle,
  FetchState,
  NameEditDialog,
  NameForm,
  ROW_SEPARATOR_CLASS,
  Skeleton,
} from "@/ui";
import { useUserName, useUserNameInput } from "./use-user-name";

// 名前が要る操作の途中で、名前を決めるダイアログ。決めても元の操作は行わない。
export function NameSetupDialog({
  open,
  onOpenChange,
  description,
  onNamed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // 名前を決める理由(どの操作に要るか)。
  description: string;
  // 名前を保存できたとき、閉じる前に呼ぶ。
  onNamed?: () => void;
}) {
  const t = useTranslations("profile");
  const { validate, save } = useUserNameInput();
  return (
    <NameEditDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("setupTitle")}
      description={description}
      label={t("userName")}
      value=""
      submitLabel={t("setupSubmit")}
      validate={validate}
      onSave={async (name) => {
        const failure = await save(name);
        if (failure === null) onNamed?.();
        return failure;
      }}
    />
  );
}

// 名前が要る操作のダイアログの前に、名前の設定を出す。名前が無ければ名前の設定を先に開き、決めたら`children`(本来のダイアログ)を描く。決めずに閉じたら`onCancel`を呼ぶ。端末に名前の写しがあれば待たない。写しが無く読み込む間は何も描かず、読めなければ再試行を出す。
export function NameFirst({
  description,
  onCancel,
  children,
}: {
  // 名前を決める理由(どの操作に要るか)。
  description: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("profile");
  const { userName, failure, retry } = useUserName();
  const named = useRef(false);
  if (userName === undefined && failure === null) return null;
  if (userName === undefined) {
    return (
      <Dialog open onOpenChange={(open) => !open && onCancel()}>
        <DialogContent>
          <div className="flex flex-col gap-3">
            <DialogTitle className="sr-only">{t("setupTitle")}</DialogTitle>
            <FetchState
              view={{ status: failure ?? "error" }}
              onRetry={retry}
              loading={null}
            />
          </div>
        </DialogContent>
      </Dialog>
    );
  }
  if (userName !== null) return children;
  return (
    <NameSetupDialog
      open
      description={description}
      onNamed={() => {
        named.current = true;
      }}
      onOpenChange={(open) => {
        if (!open && !named.current) onCancel();
      }}
    />
  );
}

// 名前が決まるまで、`children`の代わりに、名前の設定を画面の本文に出す。端末に名前の写しが無く読めない間は`children`を描かない。
export function NameRequired({
  description,
  children,
}: {
  // 名前を決める理由(どの操作に要るか)。
  description: string;
  children: ReactNode;
}) {
  const t = useTranslations("profile");
  const { userName, failure, retry } = useUserName();
  const { validate, save } = useUserNameInput();
  if (userName === undefined) {
    return (
      <FetchState
        view={failure === null ? { status: "loading" } : { status: failure }}
        onRetry={retry}
        loading={
          <div className="flex flex-col gap-4">
            <div>
              {[0, 1, 2].map((row) => (
                <div
                  key={row}
                  className={cn(
                    "flex h-11 items-center px-3",
                    ROW_SEPARATOR_CLASS,
                  )}
                >
                  <Skeleton className="h-4 w-36" />
                </div>
              ))}
            </div>
            <Skeleton className="mx-auto my-0.5 h-4 w-36" />
            <Skeleton className="h-8 rounded-lg" />
          </div>
        }
      />
    );
  }
  if (userName !== null) return children;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{description}</p>
      <NameForm
        label={t("userName")}
        value=""
        submitLabel={t("setupSubmit")}
        validate={validate}
        onSave={save}
      />
    </div>
  );
}
