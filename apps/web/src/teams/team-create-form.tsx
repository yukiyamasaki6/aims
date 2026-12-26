import { useTranslations } from "next-intl";
import { useState } from "react";
import { useNaming } from "@/profile";
import { teamPath } from "@/routes";
import { NameForm } from "@/ui";
import { isBlank } from "./team";
import { useTeams, useTeamsNavigation } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム名の欄と作成。作成を押したときにユーザー名を確かめ、決めていなければ名前の設定を開き、決めたら続けて作成する。成功したら、そのチームの画面へ進む。
// 押した後に画面を移す別の操作があれば、作成しても移らず、もう一度押して2つ作らないように欄を空に戻す。
export function TeamCreateForm() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const navigation = useTeamsNavigation();
  const failureText = useFailureText();
  const naming = useNaming({
    description: t("nameSetupForCreate"),
    submitLabel: t("nameSetupSubmit"),
  });
  // 欄を空に戻すたびに進める、欄を作り直す鍵。
  const [formKey, setFormKey] = useState(0);

  async function create(name: string) {
    const isLast = navigation.begin();
    const named = await naming.ensure();
    if (named.status === "cancelled") return null;
    if (named.status !== "ok") return failureText("createTeam", named.status);
    const result = await teams.createTeam(name);
    if (result.status !== "ok") return failureText("createTeam", result.status);
    const moved = isLast() && (await navigation.go(teamPath(result.data)));
    // 移ったら、画面ごと外れるまで処理中のままにする(画面が替わるまでの間に、もう一度押せないように)。
    if (moved) return new Promise<never>(() => {});
    setFormKey((key) => key + 1);
    return null;
  }

  return (
    <>
      <NameForm
        key={formKey}
        label={t("teamName")}
        value=""
        submitLabel={t("create")}
        validate={(name) => (isBlank(name) ? t("teamNameRequired") : null)}
        onSave={create}
      />
      {/* 作成の`<form>`の中に置くと、名前の設定の送信がポータル越しに伝わるので、外に置く。 */}
      {naming.dialog}
    </>
  );
}
