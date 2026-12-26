import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { NameFirst, useUserName } from "@/profile";
import { teamPath } from "@/routes";
import { NameForm } from "@/ui";
import { isBlank } from "./team";
import { useTeams, useTeamsNavigation } from "./teams-context";
import { useFailureText } from "./use-team-operations";

// チーム名の欄と作成。作成を押したときにユーザー名を確かめ、決めていなければ名前の設定を開く(決めても自動では作成しない)。成功したら、そのチームの画面へ進む。
export function TeamCreateForm() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const navigation = useTeamsNavigation();
  const failureText = useFailureText();
  const { confirm } = useUserName();
  const [askName, setAskName] = useState(false);
  // 結果が出る前にほかの画面へ移れるので、外れた後は画面を移さない。
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function create(name: string) {
    const userName = await confirm();
    if (userName.status !== "ok")
      return failureText("createTeam", userName.status);
    setAskName(userName.data === null);
    if (userName.data === null) return null;
    const result = await teams.createTeam(name);
    if (result.status !== "ok") return failureText("createTeam", result.status);
    if (shown.current) navigation.go(teamPath(result.data));
    return null;
  }

  return (
    <>
      <NameForm
        label={t("teamName")}
        value=""
        submitLabel={t("create")}
        validate={(name) => (isBlank(name) ? t("teamNameRequired") : null)}
        onSave={create}
      />
      {/* 作成の`<form>`の中に置くと、名前の設定の送信がポータル越しに伝わるので、外に置く。 */}
      {askName && (
        <NameFirst
          description={t("nameSetupForCreate")}
          onCancel={() => setAskName(false)}
        />
      )}
    </>
  );
}
