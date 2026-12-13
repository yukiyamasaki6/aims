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
import { useInvitationNavigation } from "./invitation-context";

// 空文字は送らない。ほかは入力のまま渡し、正規化と正しいかの確かめは参加の画面が行う。
function CodeForm({ onSubmit }: { onSubmit: (code: string) => void }) {
  const t = useTranslations("invitation");
  const inputId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [empty, setEmpty] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(code === "");
    if (code !== "") onSubmit(code);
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

// 招待コードを入力するダイアログ。照会せず、入力したコードで参加の画面(`pathOf`が作る経路)へ進む。
export function InviteCodeDialog({
  open,
  onOpenChange,
  title,
  pathOf,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  // コードの参加の画面の経路。
  pathOf: (code: string) => string;
}) {
  const navigation = useInvitationNavigation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <div className="flex flex-col gap-3">
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <CodeForm onSubmit={(code) => navigation.go(pathOf(code))} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
