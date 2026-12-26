"use client";

import { UserRoundPlus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { TEAMS_PATH } from "@/routes";
import { ScreenFrame } from "@/shell";
import {
  ActionRowList,
  BlockingConfirmDialog,
  Button,
  Dialog,
  DialogContent,
  EditableName,
  FetchState,
  SectionHeading,
  useFetchResult,
} from "@/ui";
import {
  isBlank,
  isSoleAdmin,
  isTeamAdmin,
  type TeamRole,
  type TeamView,
  teamIdOfPath,
} from "./team";
import { TeamInviteDialog } from "./team-invite-dialog";
import { TeamBody } from "./team-layout";
import { TeamMemberList, TeamMembersLoading } from "./team-member-list";
import { TeamTitleSkeleton } from "./team-skeletons";
import { useTeams, useTeamsNavigation } from "./teams-context";
import { useFailureText, useTeamOperations } from "./use-team-operations";

// refused: 管理者が自分1人のときの直接の拒否。確認の問いも実行の選択肢も持たない。
type TeamDialog = "leave" | "delete" | "demoteSelf" | "refused";

type Operations = ReturnType<typeof useTeamOperations<TeamDialog>>;

// チームの画面。初回の描画は、どのIDでも読み込み中の枠になる(静的な枠のHTMLと水和が一致する)。IDごとに部品を作り直す。
export function TeamScreen() {
  const teamId = teamIdOfPath(usePathname());
  return <TeamLoader key={teamId} teamId={teamId} />;
}

function TeamLoader({ teamId }: { teamId: string }) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const {
    view: result,
    retry,
    reload,
  } = useFetchResult(() => teams.loadTeam(teamId), teams.whenOnline);
  const operations = useTeamOperations<TeamDialog>(reload);
  const view = result.status === "ok" ? result.data : null;

  return (
    <ScreenFrame
      title={
        view ? (
          <TeamTitle view={view} busy={operations.busy} reload={reload} />
        ) : (
          result.status === "loading" && <TeamTitleSkeleton />
        )
      }
      trailing={
        view &&
        isTeamAdmin(view.team, view.selfId) && (
          <TeamInviteButton
            view={view}
            busy={operations.busy}
            reload={reload}
          />
        )
      }
    >
      <TeamBody>
        {result.status === "offline" || result.status === "error" ? (
          <FetchState view={result} onRetry={retry} />
        ) : view ? (
          <TeamContent view={view} operations={operations} />
        ) : result.status === "loading" ? (
          <TeamLoading />
        ) : (
          <p className="flex flex-1 items-center justify-center text-sm">
            {t("notFound")}
          </p>
        )}
      </TeamBody>
    </ScreenFrame>
  );
}

// ヘッダーのチームの名前。管理者には編集できる部品、そうでなければ文字。保存した後は、読み直しでチームの名前が変わるまで、保存した名前を表示する。
function TeamTitle({
  view: { selfId, team },
  busy,
  reload,
}: {
  view: TeamView;
  // 画面のほかの操作の処理中。重ねて送らないように、編集と招待を押せなくする。
  busy: boolean;
  reload: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const failureText = useFailureText();
  const [saved, setSaved] = useState<{ name: string; from: string } | null>(
    null,
  );
  if (!isTeamAdmin(team, selfId)) return team.name;

  async function save(next: string) {
    const result = await teams.renameTeam(team.id, next);
    reload();
    if (result.status !== "ok") return failureText("rename", result.status);
    setSaved({ name: next, from: team.name });
    return null;
  }

  return (
    <EditableName
      title={t("editTeamName")}
      label={t("teamName")}
      placeholder={t("teamName")}
      value={saved?.from === team.name ? saved.name : team.name}
      className="-ml-[3px]"
      disabled={busy}
      validate={(name) => (isBlank(name) ? t("teamNameRequired") : null)}
      onSave={save}
    />
  );
}

// ヘッダーの招待のボタン(管理者だけ)。
function TeamInviteButton({
  view: { team },
  busy,
  reload,
}: {
  view: TeamView;
  busy: boolean;
  reload: () => void;
}) {
  const t = useTranslations("teams");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={t("invite")}
        className="cursor-pointer p-1 disabled:cursor-default disabled:opacity-50"
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <UserRoundPlus className="size-6" />
      </button>
      {open && (
        <TeamInviteDialog
          teamId={team.id}
          invite={team.invite}
          onChanged={reload}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

// チーム管理。設定の画面と同じ行(左揃え、間は線)で、「脱退」、その下に「チームを削除」(管理者だけ。どちらも赤字だけ)。どちらも確認ダイアログを開く。
// 操作がnullのとき、「脱退」は押せず(読み込み中。管理者が自分1人かが分からない)、「チームを削除」は出さない(管理者かが分からない)。
function TeamActions({
  busy,
  onLeave,
  onDelete,
}: {
  busy: boolean;
  onLeave: (() => void) | null;
  onDelete: (() => void) | null;
}) {
  const t = useTranslations("teams");
  const action = (label: string, onClick: (() => void) | null) => (
    <Button
      type="button"
      variant="ghost"
      size="row"
      className="text-destructive hover:text-destructive"
      disabled={busy || onClick === null}
      onClick={onClick ?? undefined}
    >
      {label}
    </Button>
  );
  return (
    <section>
      <SectionHeading>{t("teamManagement")}</SectionHeading>
      <ActionRowList>
        {action(t("leaveTeam"), onLeave)}
        {onDelete && action(t("deleteTeam"), onDelete)}
      </ActionRowList>
    </section>
  );
}

// 読み込み中の本文。確定している見出しと「脱退」の行を描き、メンバーの場所だけを棒にする。
function TeamLoading() {
  return (
    <>
      <TeamMembersLoading />
      <TeamActions busy={false} onLeave={null} onDelete={null} />
    </>
  );
}

// 確認ダイアログ。確定で送り、失敗はダイアログの中に出す。やめると送らない。
function TeamDialogs({
  view: { selfId, team },
  operations: { dialog, busy, failure, run, closeDialog },
}: {
  view: TeamView;
  operations: Operations;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const navigation = useTeamsNavigation();
  // 脱退・削除の後に、戻る操作でその画面に戻らないように、参加と作成の入力の画面へ置き換えで移る。
  // 押した時点で呼ぶ。処理の間に画面を移す別の操作があれば、移らない。
  const leavingToTeams = () => {
    const isLast = navigation.begin();
    return async () => isLast() && (await navigation.replace(TEAMS_PATH));
  };
  // 確認ダイアログの無い操作(メンバーの行)の失敗も、拒否と同じ形のダイアログで出す。
  const refused = dialog === "refused" || (dialog === null && failure !== null);
  const common = {
    onOpenChange: (open: boolean) => {
      if (!open) closeDialog();
    },
    busy,
    error: failure,
  };
  return (
    <>
      <BlockingConfirmDialog
        {...common}
        open={dialog === "leave"}
        description={t("leaveConfirm")}
        confirmLabel={t("leaveConfirmSubmit")}
        onConfirm={() =>
          void run(
            "leaveTeam",
            () => teams.leaveTeam(team.id),
            leavingToTeams(),
          )
        }
      />
      <BlockingConfirmDialog
        {...common}
        open={dialog === "delete"}
        description={t("deleteTeamConfirm")}
        onConfirm={() =>
          void run(
            "deleteTeam",
            () => teams.deleteTeam(team.id),
            leavingToTeams(),
          )
        }
      />
      <Dialog
        open={refused}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogContent>
          <div className="flex flex-col gap-4">
            <p className="text-destructive text-sm">{failure}</p>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={closeDialog}>
                {t("close")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <BlockingConfirmDialog
        {...common}
        open={dialog === "demoteSelf"}
        description={t("demoteSelfConfirm")}
        confirmLabel={t("demoteSelfConfirmSubmit")}
        onConfirm={() =>
          void run("changeMemberRole", () =>
            teams.setMemberRole(team.id, selfId, "member"),
          )
        }
      />
    </>
  );
}

function TeamContent({
  view,
  operations,
}: {
  view: TeamView;
  operations: Operations;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const { team, selfId } = view;
  const { busy, run, openDialog } = operations;
  const isAdmin = isTeamAdmin(team, selfId);
  const memberRun = (
    operation: "changeMemberRole" | "removeMember",
    send: () => ReturnType<typeof teams.removeMember>,
  ) => void run(operation, send);
  return (
    <>
      <TeamMemberList
        team={team}
        selfId={selfId}
        busy={busy}
        onChangeRole={(userId: string, role: TeamRole) =>
          memberRun("changeMemberRole", () =>
            teams.setMemberRole(team.id, userId, role),
          )
        }
        onDemoteSelf={() =>
          isSoleAdmin(team, selfId)
            ? openDialog("refused", t("soleAdminFailure.changeMemberRole"))
            : openDialog("demoteSelf")
        }
        onRemove={(userId) =>
          memberRun("removeMember", () => teams.removeMember(team.id, userId))
        }
      />
      <TeamActions
        busy={busy}
        onLeave={() =>
          isSoleAdmin(team, selfId)
            ? openDialog("refused", t("soleAdminFailure.leaveTeam"))
            : openDialog("leave")
        }
        onDelete={isAdmin ? () => openDialog("delete") : null}
      />
      <TeamDialogs view={view} operations={operations} />
    </>
  );
}
