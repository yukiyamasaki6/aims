"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  FieldError,
  Input,
} from "@/ui";
import { normalizeInviteCode } from "./invite-code";

// 空文字は送らない。ほかは正規化して渡し、正しいかは参加の画面が確かめる。
function CodeForm({ onSubmit }: { onSubmit: (code: string) => void }) {
  const t = useTranslations("invitation");
  const inputId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [empty, setEmpty] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(code === "");
    if (code !== "") onSubmit(normalizeInviteCode(code));
  }
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <FieldError
        errorId={errorId}
        error={empty ? t("codeRequired") : undefined}
      >
        {(aria) => (
          <>
            <label htmlFor={inputId} className="text-muted-foreground text-xs">
              {t("codeLabel")}
            </label>
            <Input
              id={inputId}
              value={code}
              autoCapitalize="characters"
              autoComplete="off"
              onChange={(event) => setCode(event.target.value)}
              {...aria}
            />
          </>
        )}
      </FieldError>
      <Button type="submit" className="w-full">
        {t("next")}
      </Button>
    </form>
  );
}

// 招待コードを入力するダイアログ。照会せず、入力したコードを呼び出し側へ渡す。
export function InviteCodeDialog({
  open,
  onOpenChange,
  title,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onSubmit: (code: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <div className="flex flex-col gap-3">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <CodeForm
            onSubmit={(code) => {
              onOpenChange(false);
              onSubmit(code);
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
