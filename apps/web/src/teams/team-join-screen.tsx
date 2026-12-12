"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Suspense } from "react";
import {
  JoinBody,
  JoinFlow,
  normalizeInviteCode,
  TargetRow,
} from "@/invitation";
import { NameRequired } from "@/profile";
import { INVITE_PARAM, TEAMS_PATH, teamPath } from "@/routes";
import { AppLink, ScreenFrame, useAppFollow } from "@/shell";
import { buttonVariants, cn, RowList } from "@/ui";
import { BackToTeams } from "./team-layout";
import { useTeams } from "./teams-context";

// 招待のURLのコードのチームを確かめて参加する。ユーザー名が無ければ、先に名前を決める。
function TeamJoin() {
  const t = useTranslations("teams");
  const teams = useTeams();
  const follow = useAppFollow();
  const code = normalizeInviteCode(useSearchParams().get(INVITE_PARAM) ?? "");
  return (
    <NameRequired description={t("nameSetupForJoin")}>
      <JoinFlow
        key={code}
        code={code}
        lookup={teams.lookupInvite}
        join={teams.joinTeam}
        whenOnline={teams.whenOnline}
        // 戻る操作で参加の画面に戻らないように、置き換えて移る。
        onJoined={(teamId) => follow?.(teamPath(teamId), true)}
        exit={
          <AppLink
            href={TEAMS_PATH}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {t("toList")}
          </AppLink>
        }
      >
        {(team) => (
          <div className="flex flex-col gap-4">
            <RowList>
              <TargetRow label={t("teamName")}>{team.name}</TargetRow>
              <TargetRow label={t("joinTargetAdmins")}>
                {team.adminNames.join(t("joinAdminSeparator"))}
              </TargetRow>
              <TargetRow label={t("members")}>
                {t("memberCount", { count: String(team.memberCount) })}
              </TargetRow>
            </RowList>
            <p className="text-balance text-center text-muted-foreground text-sm">
              {t("joinNote")}
            </p>
          </div>
        )}
      </JoinFlow>
    </NameRequired>
  );
}

export function TeamJoinScreen() {
  const t = useTranslations("teams");
  return (
    <ScreenFrame leading={<BackToTeams />} title={t("joinTeam")}>
      <JoinBody>
        {/* URLのクエリは、静的な枠の描画では読めない。 */}
        <Suspense>
          <TeamJoin />
        </Suspense>
      </JoinBody>
    </ScreenFrame>
  );
}
