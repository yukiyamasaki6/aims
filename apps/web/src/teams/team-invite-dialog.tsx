"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useOperation } from "@/action";
import {
  type InviteCode,
  InviteDialog,
  useInviteFailureText,
} from "@/invitation";
import { teamInvitePath } from "@/routes";
import { TEAM_INVITE_PERIODS } from "./invite-periods";
import type { TeamResult } from "./team";
import { useTeamData, useTeams } from "./teams-context";

// チームの招待のダイアログ。開くたびに招待コードを読む。発行は応答のコードと期限を、無効化の成功は「コードなし」を表示し、読み直さない。無効化の失敗(結果不明を含む)だけ、読み直す。
export function TeamInviteDialog({
  teamId,
  onChanged,
  onClose,
}: {
  teamId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useInviteFailureText();
  const { view, retry } = useTeamData(() => teams.loadTeam(teamId));
  const { pending, failure, run } = useOperation<true, string>();
  // 操作の応答から決めた表示するコード。無ければ、読み込んだコードを表示する。
  const [shown, setShown] = useState<{ invite: InviteCode | null } | null>(
    null,
  );

  async function change<T>(
    operation: "issue" | "invalidate",
    send: () => Promise<TeamResult<T>>,
    decide: (data: T) => InviteCode | null,
  ) {
    const result = await run(true, send, (sent) =>
      sent.status === "ok"
        ? null
        : failureText(
            operation,
            sent.status === "offline" ? "offline" : "failed",
          ),
    );
    // 失敗と通信できない場合は、表示を変えない(同じ操作を再試行できる)。
    if (result?.status !== "ok") return;
    setShown({ invite: decide(result.data) });
    onChanged();
  }

  return (
    <InviteDialog
      title={t("invite")}
      description={t("inviteNote")}
      shareText={t("inviteShareText")}
      view={
        view.status !== "ok"
          ? view
          : view.data
            ? {
                status: "ok",
                data: shown ? shown.invite : view.data.team.invite,
              }
            : { status: "error" }
      }
      periods={TEAM_INVITE_PERIODS}
      onRetry={retry}
      pathOf={teamInvitePath}
      busy={pending !== null}
      failure={failure}
      onIssue={(seconds) =>
        void change(
          "issue",
          () => teams.issueInviteCode(teamId, seconds),
          (invite) => invite,
        )
      }
      onDelete={() =>
        void change(
          "invalidate",
          () => teams.deleteInviteCode(teamId),
          () => null,
        )
      }
      onClose={onClose}
    />
  );
}
