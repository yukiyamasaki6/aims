"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useOperation } from "@/action";
import { InlineTextEditor, SectionHeading } from "@/ui";
import { isBlank, type TeamResult } from "./team";
import { useTeamData, useTeams } from "./teams-context";
import { useFailureText } from "./use-team-operations";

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

export type ChangeUserName = ReturnType<typeof useUserName>["changeUserName"];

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
  // 処理中は、送っている名前である。
  const { pending: sending, failure, run } = useOperation<string, string>();

  function commit(next: string) {
    if (isBlank(next)) return;
    void run(
      next,
      () => changeUserName(next),
      (result) =>
        result.status === "ok" ? null : failureText("rename", result.status),
    );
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
        onCommit={commit}
      />
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure}
        </p>
      )}
    </section>
  );
}
