"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useId, useState } from "react";
import { BusyButton, FieldError, Input } from "@/ui";
import { useInvitationNavigation } from "./invitation-context";

// 招待コードの欄と送信。照会せず、入力したコードで参加の画面(`pathOf`が作る経路)へ進む。
// 参加の画面の準備を待つ間は送信を処理中にし、移らないと決まれば、入力を残して解く。移ったときは、画面ごと外れるまで解かない。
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
  const [moving, setMoving] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setEmpty(code === "");
    if (code === "") return;
    setMoving(true);
    if (!(await navigation.go(pathOf(code)))) setMoving(false);
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => void submit(event)}
    >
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
      <BusyButton type="submit" className="w-full" busy={moving}>
        {submitLabel ?? t("next")}
      </BusyButton>
    </form>
  );
}
