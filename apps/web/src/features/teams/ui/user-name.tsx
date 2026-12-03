"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { InlineTextEditor } from "@/components/inline-text-editor";
import { SectionHeading } from "@/components/section-heading";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMountedRef } from "@/hooks/use-mounted-ref";
import type { TeamResult } from "../domain/team";
import { useTeamCommands } from "./teams-context";
import { useFailureText, useTeamData } from "./use-team-screen";

// 自分のユーザー名の読み込みと変更。読み込めた名前は`userName`(決めていなければnull)、保存に成功した後は保存した名前になる。`result`は読み込み中はnull。
export function useUserName() {
  const commands = useTeamCommands();
  const mounted = useMountedRef();
  const { result, retry } = useTeamData(commands.loadUserName);
  // 保存に成功した名前。読み込んだ名前より新しい。
  const [saved, setSaved] = useState<string | null>(null);
  const loaded = result?.status === "ok" ? result.data : null;
  // 保存し、成功したときだけ保存済みのユーザー名を変える。
  const changeUserName = async (name: string): Promise<TeamResult> => {
    const changed = await commands.changeUserName(name);
    if (changed.status === "ok" && mounted.current) setSaved(name);
    return changed;
  };
  return { result, retry, userName: saved ?? loaded, changeUserName };
}

export type ChangeUserName = ReturnType<typeof useUserName>["changeUserName"];

// 決めていないユーザー名の設定。メッセージ、入力欄、「交流を開始」だけを出し、送る間はボタンだけを押せなくする。空のときは送らない。
export function UserNameSetupForm({
  changeUserName,
}: {
  changeUserName: ChangeUserName;
}) {
  const t = useTranslations("teams");
  const failureText = useFailureText();
  const mounted = useMountedRef();
  const inputId = useId();
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function submit() {
    if (name === "" || sending) return;
    setFailure(null);
    setSending(true);
    const result = await changeUserName(name);
    if (!mounted.current || result.status === "ok") return;
    setFailure(failureText("rename", result.status));
    setSending(false);
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm">{t("userNameSetup")}</p>
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-muted-foreground text-xs">
          {t("userName")}
        </label>
        <Input
          id={inputId}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <Button type="submit" disabled={sending}>
        {t("userNameStart")}
      </Button>
      {failure && (
        <p role="alert" className="text-center text-destructive text-sm">
          {failure}
        </p>
      )}
    </form>
  );
}

// 一覧の画面のユーザー名。ラウンド名と同じ操作で編集する。送る間は入力した名前を表示し、失敗したら保存済みの名前に戻して文言を出す。
export function UserNameEditor({
  userName,
  changeUserName,
}: {
  userName: string | null;
  changeUserName: ChangeUserName;
}) {
  const t = useTranslations("teams");
  const failureText = useFailureText();
  const mounted = useMountedRef();
  const [sending, setSending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const headingId = useId();

  async function commit(next: string) {
    if (next === "") return;
    setFailure(null);
    setSending(next);
    const result = await changeUserName(next);
    if (!mounted.current) return;
    setSending(null);
    if (result.status !== "ok")
      setFailure(failureText("rename", result.status));
  }

  const shown = sending ?? userName ?? "";
  return (
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>{t("userName")}</SectionHeading>
      <InlineTextEditor
        value={shown}
        placeholder={t("userNamePlaceholder")}
        editLabel={
          shown === ""
            ? t("userNameEdit")
            : t("userNameEditNamed", { name: shown })
        }
        inputLabel={t("userName")}
        className="ml-1.5"
        disabled={sending !== null}
        onCommit={(next) => void commit(next)}
      />
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      )}
    </section>
  );
}
