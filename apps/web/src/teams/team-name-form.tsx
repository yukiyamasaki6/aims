"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { BackButton, ScreenFrame } from "@/shell";
import { NameForm } from "@/ui";
import { isBlank } from "./team";
import { useTeams } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム名の項目の画面。ユーザー名の項目の画面と同じく、見出しと戻る操作の下に、入力欄と保存の部品を置く。保存に成功したら「全般」へ戻り、成功の表示は出さない。
// 欄は開いたときの名前で、後から名前が替わっても変えない。
// 保存の応答待ち中に画面が外れたときは、後から届いた成功でも移らず、失敗は示さない(保存そのものは止めない)。
// renaming: 改名の処理中(画面が外れても続くように、呼び出し側が持つ)。onBack: 「全般」へ戻る。
export function TeamNameForm({
  teamId,
  name,
  renaming,
  onRenamingChange,
  onRenamed,
  reload,
  onBack,
}: {
  teamId: string;
  name: string;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  onRenamed: (name: string) => void;
  reload: () => void;
  onBack: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useFailureText();
  // Strict Modeの再実行でも、表示されている間だけ真になる。
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function save(next: string) {
    onRenamingChange(true);
    const result = await teams.renameTeam(teamId, next);
    onRenamingChange(false);
    reload();
    if (result.status !== "ok") return failureText("rename", result.status);
    onRenamed(next);
    return null;
  }

  return (
    <ScreenFrame
      title={t("teamName")}
      leading={<BackButton label={t("back")} onBack={onBack} />}
    >
      <div className="h-full overflow-y-auto">
        <main className="mx-auto flex min-h-full max-w-sm flex-col items-center justify-center gap-4 p-8">
          <div className="w-full">
            <NameForm
              label={t("teamName")}
              value={name}
              busy={renaming}
              validate={(next) =>
                isBlank(next) ? t("teamNameRequired") : null
              }
              onSave={save}
              onDone={() => {
                if (shown.current) onBack();
              }}
            />
          </div>
        </main>
      </div>
    </ScreenFrame>
  );
}
