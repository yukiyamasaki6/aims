"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { Button, FieldError, Input } from "@/ui";
import { useInvitationNavigation } from "./invitation-context";

// 招待コードの欄と送信。照会せず、入力したコードで参加の画面(`pathOf`が作る経路)へ進む。
// 空文字は送らない。ほかは入力のまま渡し、正規化と正しいかの確かめは参加の画面が行う。
export function InviteCodeForm({
  pathOf,
  submitLabel,
}: {
  // コードの参加の画面の経路。
  pathOf: (code: string) => string;
  // 送信のボタンの文言。渡さなければ「次へ」。
  submitLabel?: string;
}) {
  const t = useTranslations("invitation");
  const navigation = useInvitationNavigation();
  const inputId = useId();
  const errorId = useId();
  const [code, setCode] = useState("");
  const [empty, setEmpty] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(code === "");
    if (code !== "") navigation.go(pathOf(code));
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
        {submitLabel ?? t("next")}
      </Button>
    </form>
  );
}
