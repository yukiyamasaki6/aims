"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import {
  Button,
  FieldError,
  InlineTextEditor,
  Input,
  SectionHeading,
} from "@/ui";
import { isBlank, type TeamResult } from "./team";
import { useTeamData, useTeams } from "./teams-context";
import { useFailureText, useOperationGate } from "./use-team-operations";

// 自分のユーザー名の読み込みと変更。読み込めた名前は`userName`(決めていなければnull)、保存に成功した後は保存した名前になる。
export function useUserName() {
  const teams = useTeams();
  const { view, retry } = useTeamData(teams.loadUserName);
  // 保存に成功した名前。読み込んだ名前より新しい。
  const [saved, setSaved] = useState<string | null>(null);
  const loaded = view.status === "ok" ? view.data : null;
  // 保存し、成功したときだけ保存済みのユーザー名を変える。
  const changeUserName = async (name: string): Promise<TeamResult> => {
    const changed = await teams.changeUserName(name);
    if (changed.status === "ok") setSaved(name);
    return changed;
  };
  return { view, retry, userName: saved ?? loaded, changeUserName };
}

type ChangeUserName = ReturnType<typeof useUserName>["changeUserName"];

// 決めていないユーザー名の設定。入力欄と「交流を開始」を出し、送る間はボタンだけを押せなくする。空のときは送らず、欄の下に誤りを出す。
export function UserNameSetupForm({
  changeUserName,
}: {
  changeUserName: ChangeUserName;
}) {
  const t = useTranslations("teams");
  const failureText = useFailureText();
  const gate = useOperationGate();
  const inputId = useId();
  const errorId = useId();
  const [name, setName] = useState("");
  const [empty, setEmpty] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  // 成功したときは、親が追加の画面へ替えるまで、送る間の表示のままにする。
  async function submit() {
    setEmpty(isBlank(name));
    if (isBlank(name)) return;
    const gated = await gate.run(() => {
      setFailure(null);
      setSending(true);
      return changeUserName(name);
    });
    if (gated.status !== "done" || gated.result.status === "ok") return;
    setFailure(failureText("rename", gated.result.status));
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
      <FieldError
        errorId={errorId}
        error={empty ? t("userNameRequired") : undefined}
      >
        {(aria) => (
          <>
            <label htmlFor={inputId} className="text-muted-foreground text-xs">
              {t("userName")}
            </label>
            <Input
              id={inputId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              {...aria}
            />
          </>
        )}
      </FieldError>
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
  const gate = useOperationGate();
  const [sending, setSending] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  async function commit(next: string) {
    if (isBlank(next)) return;
    const gated = await gate.run(() => {
      setFailure(null);
      setSending(next);
      return changeUserName(next);
    });
    if (gated.status !== "done") return;
    setSending(null);
    if (gated.result.status !== "ok")
      setFailure(failureText("rename", gated.result.status));
  }

  const shown = sending ?? userName ?? "";
  return (
    <section>
      <SectionHeading>{t("userName")}</SectionHeading>
      <InlineTextEditor
        value={shown}
        placeholder={t("userNamePlaceholder")}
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
