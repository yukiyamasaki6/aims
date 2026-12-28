"use client";

import { Settings, UserRoundPlus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { FetchResult } from "@/action";
import { TEAMS_PATH, teamPath } from "@/routes";
import { ScreenFrame, useArrival, useBeginMove, useHashRoute } from "@/shell";
import {
  BlockingConfirmDialog,
  Button,
  Dialog,
  DialogContent,
  FetchState,
  useFetchResult,
} from "@/ui";
import {
  isSoleAdmin,
  isTeamAdmin,
  type TeamRole,
  type TeamView,
  teamIdOfPath,
  teamKeyOf,
} from "./team";
import { TeamGeneralSettings } from "./team-general-settings";
import { TeamInviteDialog } from "./team-invite-dialog";
import { TeamBody } from "./team-layout";
import { TeamMemberList } from "./team-member-list";
import { TeamNameForm } from "./team-name-form";
import { TeamSettingsBody, TeamSettingsDialog } from "./team-settings-dialog";
import {
  TEAM_SETTINGS_ROUTE,
  type TeamSettingsView,
} from "./team-settings-location";
import { useTeams, useTeamsNavigation } from "./teams-context";
import { useTeamOperations } from "./use-team-operations";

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
  const { view, dialog, closeDialog } = operations;
  // チーム設定の開閉と分類は、URLのハッシュと履歴から決める。
  const route = useHashRoute(TEAM_SETTINGS_ROUTE);
  const { view: settingsView, move, close: closeSettings } = route;
  // 改名の処理中と、保存した名前。チーム設定を閉じても残るように、画面が持つ。
  const [renaming, setRenaming] = useState(false);
  const [saved, setSaved] = useState<{ name: string; from: string } | null>(
    null,
  );

  // チームが見つからなければ、チーム設定を閉じる。
  const missing = result.status === "ok" && !view;
  useEffect(() => {
    if (missing && settingsView !== null) void closeSettings();
  }, [missing, settingsView, closeSettings]);

  // 確認のダイアログは、チーム設定と一緒に閉じる。送った操作は続ける。
  useEffect(() => {
    if (settingsView === null && dialog !== null) closeDialog();
  }, [settingsView, dialog, closeDialog]);

  // チーム名の項目の画面は管理者だけが開ける。そうでなければ「全般」にする。
  const forbidden =
    settingsView === "name" &&
    view !== null &&
    !isTeamAdmin(view.team, view.selfId);
  useEffect(() => {
    if (forbidden) move("general");
  }, [forbidden, move]);

  // 保存した後は、読み直しでチームの名前が変わるまで、保存した名前を表示する。
  const name =
    view && (saved?.from === view.team.name ? saved.name : view.team.name);

  return (
    <ScreenFrame
      title={name}
      trailing={
        view && (
          <>
            {isTeamAdmin(view.team, view.selfId) && (
              <TeamInviteButton
                view={view}
                busy={operations.busy}
                reload={reload}
              />
            )}
            <TeamSettingsButton open={route.open} reload={reload} />
          </>
        )
      }
    >
      <TeamBody>
        {result.status !== "ok" ? (
          <FetchState view={result} retrying={retrying} onRetry={reload} />
        ) : view && name !== null ? (
          <>
            <TeamSettings
              view={view}
              name={name}
              settingsView={settingsView}
              onMove={move}
              onBack={route.back}
              closeSettings={closeSettings}
              operations={operations}
              renaming={renaming}
              onRenamingChange={setRenaming}
              onRenamed={(next) =>
                setSaved({ name: next, from: view.team.name })
              }
              reload={reload}
            />
            {/* チーム設定が開いている間は、チーム設定の中に入れ子で出す。 */}
            {settingsView === null && <TeamNotices operations={operations} />}
          </>
        ) : (
          <p className="flex flex-1 items-center justify-center text-sm">
            {t("notFound")}
          </p>
        )}
      </TeamBody>
    </ScreenFrame>
  );
}

// ヘッダーのチーム設定を開くボタン。押すと、手元の内容を出してチーム設定を開き、裏で読み直す。
function TeamSettingsButton({
  open,
  reload,
}: {
  open: () => void;
  reload: () => void;
}) {
  const t = useTranslations("teams");
  const begin = useBeginMove();
  return (
    <button
      type="button"
      aria-label={t("teamSettings")}
      className="cursor-pointer p-1"
      onClick={() => {
        // チーム設定はURLのハッシュで開くので、下の画面が後から移ると閉じる。待っている移動をやめる。
        begin();
        open();
        reload();
      }}
    >
      <Settings className="size-6" />
    </button>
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

// 確認ダイアログ。確定で送り、失敗はダイアログの中に出す。やめると送らない。
function TeamDialogs({
  view: { selfId, team },
  operations: { dialog, busy, failure, run, closeDialog },
  closeSettings,
}: {
  view: TeamView;
  operations: Operations;
  closeSettings: () => Promise<void>;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const navigation = useTeamsNavigation();
  // 脱退・削除の後に、戻る操作でその画面に戻らないように、チーム設定が積んだ履歴を戻してから、参加と作成の入力の画面へ置き換えで移る。
  // 既に別の画面へ移っていれば、移さない。履歴を戻すのを待つ間に移ることもあるので、待った後にも確かめる。
  const leaveToTeams = async () => {
    const isHere = () => window.location.pathname === teamPath(team.id);
    if (!isHere()) return;
    await closeSettings();
    if (isHere()) void navigation.replace(TEAMS_PATH);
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
        nested
        {...common}
        open={dialog === "leave"}
        description={t("leaveConfirm")}
        confirmLabel={t("leaveConfirmSubmit")}
        onConfirm={() =>
          void run("leaveTeam", () => teams.leaveTeam(team.id), leaveToTeams)
        }
      />
      <BlockingConfirmDialog
        nested
        {...common}
        open={dialog === "delete"}
        description={t("deleteTeamConfirm")}
        onConfirm={() =>
          void run("deleteTeam", () => teams.deleteTeam(team.id), leaveToTeams)
        }
      />
      <BlockingConfirmDialog
        nested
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
  nested = false,
}: {
  operations: Operations;
  nested?: boolean;
}) {
  const t = useTranslations("teams");
  return (
    // 開くのは示すものがあるときだけなので、開閉の知らせは閉じることである。
    <Dialog open={notices.length > 0} onOpenChange={clearNotices}>
      <DialogContent nested={nested}>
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

// チーム設定と、その表示の中身と、その中で開くダイアログ。
function TeamSettings({
  view,
  name,
  settingsView,
  onMove,
  onBack,
  closeSettings,
  operations,
  renaming,
  onRenamingChange,
  onRenamed,
  reload,
}: {
  view: TeamView;
  name: string;
  settingsView: TeamSettingsView | null;
  onMove: (view: TeamSettingsView) => void;
  onBack: () => void;
  closeSettings: () => Promise<void>;
  operations: Operations;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
  onRenamed: (name: string) => void;
  reload: () => void;
}) {
  const t = useTranslations("teams");
  const teams = useTeams();
  const { team, selfId } = view;
  const { busy, changeMember, notify, openDialog } = operations;
  return (
    <TeamSettingsDialog
      view={settingsView}
      onMove={onMove}
      onClose={() => void closeSettings()}
    >
      {settingsView === "members" && (
        <TeamSettingsBody>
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
        </TeamSettingsBody>
      )}
      {settingsView === "general" && (
        <TeamSettingsBody>
          <TeamGeneralSettings
            view={view}
            name={name}
            busy={busy}
            onEditName={() => onMove("name")}
            onLeave={() =>
              isSoleAdmin(team, selfId)
                ? notify(t("soleAdminFailure.leaveTeam"))
                : openDialog("leave")
            }
            onDelete={() => openDialog("delete")}
          />
        </TeamSettingsBody>
      )}
      {settingsView === "name" && isTeamAdmin(team, selfId) && (
        <TeamNameForm
          teamId={team.id}
          name={name}
          renaming={renaming}
          onRenamingChange={onRenamingChange}
          onRenamed={onRenamed}
          reload={reload}
          onBack={onBack}
        />
      )}
      <TeamDialogs
        view={view}
        operations={operations}
        closeSettings={closeSettings}
      />
      <TeamNotices operations={operations} nested />
    </TeamSettingsDialog>
  );
}
