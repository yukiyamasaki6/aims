"use client";

import { UserRoundPlus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FetchResult } from "@/action";
import { TEAMS_PATH, teamPath } from "@/routes";
import { ScreenFrame, useArrival } from "@/shell";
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
  teamKeyOf,
} from "./team";
import { TeamInviteDialog } from "./team-invite-dialog";
import { TeamBody } from "./team-layout";
import { TeamMemberList } from "./team-member-list";
import { useTeams, useTeamsNavigation } from "./teams-context";
import { useFailureText, useTeamOperations } from "./use-team-operations";

type TeamDialog = "leave" | "delete" | "demoteSelf";

type Operations = ReturnType<typeof useTeamOperations<TeamDialog>>;

// チームの画面。準備した結果が届くまでは枠だけを描く(初回の描画はどのIDでも枠になり、静的な枠のHTMLと水和が一致する)。IDごとに部品を作り直す。
export function TeamScreen() {
  const teamId = teamIdOfPath(usePathname());
  return <TeamArrival key={teamId} teamId={teamId} />;
}

function TeamArrival({ teamId }: { teamId: string }) {
  const loaded = useArrival<FetchResult<TeamView | null>>(
    useTeamsNavigation(),
    teamKeyOf(teamId),
  );
  if (loaded === null) {
    return (
      <ScreenFrame>
        <TeamBody />
      </ScreenFrame>
    );
  }
  return <LoadedTeam teamId={teamId} loaded={loaded} />;
}

function LoadedTeam({
  teamId,
  loaded,
}: {
  teamId: string;
  loaded: FetchResult<TeamView | null>;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const {
    view: result,
    retrying,
    reload,
  } = useFetchResult(() => teams.loadTeam(teamId), teams.whenOnline, loaded);
  const operations = useTeamOperations<TeamDialog>(
    result.status === "ok" ? result.data : null,
    reload,
  );
  const { view } = operations;

  return (
    <ScreenFrame
      title={
        view && <TeamTitle view={view} busy={operations.busy} reload={reload} />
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
        {result.status !== "ok" ? (
          <FetchState view={result} retrying={retrying} onRetry={reload} />
        ) : view ? (
          <TeamContent view={view} operations={operations} />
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
  // 確認の操作の処理中。重ねて送らないように、編集と招待を押せなくする。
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

// ヘッダーの招待のボタン(管理者だけ)。押すと、手元の招待を出してダイアログを開き、裏で読み直す(ほかの管理者の発行と無効化が出る)。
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
        onClick={() => {
          setOpen(true);
          reload();
        }}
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
function TeamActions({
  busy,
  onLeave,
  onDelete,
}: {
  busy: boolean;
  onLeave: () => void;
  onDelete: (() => void) | null;
}) {
  const t = useTranslations("teams");
  const action = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      size="row"
      className="text-destructive hover:text-destructive"
      disabled={busy}
      onClick={onClick}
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
  // 既に別の画面へ移っていれば、移さない。
  const leaveToTeams = () => {
    if (window.location.pathname === teamPath(team.id))
      void navigation.replace(TEAMS_PATH);
  };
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
          void run("leaveTeam", () => teams.leaveTeam(team.id), leaveToTeams)
        }
      />
      <BlockingConfirmDialog
        {...common}
        open={dialog === "delete"}
        description={t("deleteTeamConfirm")}
        onConfirm={() =>
          void run("deleteTeam", () => teams.deleteTeam(team.id), leaveToTeams)
        }
      />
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

// 確認の無い操作の失敗と、管理者が自分1人のときの直接の拒否を、1件1行で示すダイアログ。
function TeamNotices({
  operations: { notices, clearNotices },
}: {
  operations: Operations;
}) {
  const t = useTranslations("teams");
  return (
    // 開くのは示すものがあるときだけなので、開閉の知らせは閉じることである。
    <Dialog open={notices.length > 0} onOpenChange={clearNotices}>
      <DialogContent>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1 text-destructive text-sm">
            {notices.map((notice, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 同じ文が並びえて、並びは後ろに足すだけである
              <p key={index}>{notice}</p>
            ))}
          </div>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={clearNotices}>
              {t("close")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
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
  const { busy, changeMember, notify, openDialog } = operations;
  const isAdmin = isTeamAdmin(team, selfId);
  return (
    <>
      <TeamMemberList
        team={team}
        selfId={selfId}
        busy={busy}
        onChangeRole={(userId: string, role: TeamRole) =>
          void changeMember("changeMemberRole", { userId, role }, () =>
            teams.setMemberRole(team.id, userId, role),
          )
        }
        onDemoteSelf={() =>
          isSoleAdmin(team, selfId)
            ? notify(t("soleAdminFailure.changeMemberRole"))
            : openDialog("demoteSelf")
        }
        onRemove={(userId) =>
          void changeMember("removeMember", { userId, role: null }, () =>
            teams.removeMember(team.id, userId),
          )
        }
      />
      <TeamActions
        busy={busy}
        onLeave={() =>
          isSoleAdmin(team, selfId)
            ? notify(t("soleAdminFailure.leaveTeam"))
            : openDialog("leave")
        }
        onDelete={isAdmin ? () => openDialog("delete") : null}
      />
      <TeamDialogs view={view} operations={operations} />
      <TeamNotices operations={operations} />
    </>
  );
}
