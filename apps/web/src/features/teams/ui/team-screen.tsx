"use client";

import { Check, Copy, Plus } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { InlineTextEditor } from "@/components/inline-text-editor";
import { RowList } from "@/components/row-list";
import { ScreenFrame } from "@/components/screen-frame";
import { SectionHeading } from "@/components/section-heading";
import { Button } from "@/components/ui/button";
import { BlockingConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { TEAMS_PATH } from "@/routes";
import {
  formatInviteCode,
  isSoleAdmin,
  isTeamAdmin,
  type Team,
  type TeamResult,
  type TeamRole,
  type TeamView,
} from "../domain/team";
import { teamIdOfPath } from "../domain/team-routes";
import {
  BackToTeams,
  TeamBody,
  TeamLoading,
  TeamLoadState,
} from "./team-load-state";
import { TeamMemberList } from "./team-member-list";
import { TeamDetailSkeleton } from "./team-skeletons";
import { useTeamCommands } from "./teams-context";
import {
  type FailurePlace,
  useTeamData,
  useTeamOperations,
} from "./use-team-screen";

// refused: 管理者が自分1人のときの直接の拒否。確認の問いも実行の選択肢も持たない。
type TeamDialog = "leave" | "delete" | "demoteSelf" | "refused";

type Operations = ReturnType<typeof useTeamOperations<TeamDialog>>;

// IDが読めないパスは、問い合わせずに見つからないとする。
const NOT_FOUND: TeamResult<null> = { status: "ok", data: null };

// チームの画面。初回の描画は、どのIDでも読み込み中の枠になる(静的な枠のHTMLと水和が一致する)。IDごとに部品を作り直す。
export function TeamScreen() {
  const teamId = teamIdOfPath(usePathname());
  return <TeamLoader key={teamId} teamId={teamId} />;
}

// 失敗の文言を出す場所が、今の画面にあるか。無ければ(見つからない)画面の先頭に出す。
function hasPlace(place: FailurePlace, view: TeamView | null): boolean {
  if (view === null || place === "top") return false;
  if (place === "join" || place === "create") return false;
  return true;
}

function TeamLoader({ teamId }: { teamId: string | null }) {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const load = useCallback(
    (): Promise<TeamResult<TeamView | null>> =>
      teamId === null ? Promise.resolve(NOT_FOUND) : commands.loadTeam(teamId),
    [commands, teamId],
  );
  const { result, retry, reload } = useTeamData(load);
  const operations = useTeamOperations<TeamDialog>(reload);
  const view = result?.status === "ok" ? result.data : null;
  const { failure } = operations;
  const topFailure =
    failure && !hasPlace(failure.place, view) ? failure.text : null;

  return (
    <ScreenFrame
      leading={<BackToTeams />}
      title={view && <TeamTitle view={view} operations={operations} />}
    >
      <TeamBody>
        {topFailure && (
          <p role="alert" className="text-destructive text-sm">
            {topFailure}
          </p>
        )}
        {result === null ? (
          <TeamLoading>
            <TeamDetailSkeleton />
          </TeamLoading>
        ) : result.status !== "ok" ? (
          <TeamLoadState status={result.status} onRetry={retry} />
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

// ヘッダーのチームの名前。管理者にはその場で編集できる部品、そうでなければ文字。成功した後は、読み直しでチームの名前が変わるまで、入力した名前を表示する。
function TeamTitle({
  view: { selfId, team },
  operations: { busy, run },
}: {
  view: TeamView;
  operations: Operations;
}) {
  const t = useTranslations("teams");
  const commands = useTeamCommands();
  const [sent, setSent] = useState<{ name: string; from: string } | null>(null);
  if (!isTeamAdmin(team, selfId)) return team.name;
  const name = sent?.from === team.name ? sent.name : team.name;

  function commit(next: string) {
    if (next === "") return;
    setSent({ name: next, from: team.name });
    void run("rename", async () => {
      const result = await commands.renameTeam(team.id, next);
      if (result.status !== "ok") setSent(null);
      return result;
    });
  }

  return (
    <InlineTextEditor
      value={name}
      placeholder={t("teamName")}
      editLabel={t("teamNameEditNamed", { name })}
      inputLabel={t("teamName")}
      className="-ml-[3px]"
      disabled={busy}
      onCommit={commit}
    />
  );
}

// コピーしたことを示す時間。
const COPIED_MS = 1500;

// 招待コードの領域。どこを押しても、表示と同じ区切りのあるコードをコピーする。コピーの結果は表示せず、押した後の短い間だけアイコンをチェックの緑にする。
function InviteCodeCopy({ shown }: { shown: string }) {
  const t = useTranslations("teams");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  function copy() {
    void navigator.clipboard?.writeText(shown)?.catch(() => {});
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      aria-label={t("inviteCodeCopy", { code: shown })}
      className={`${INVITE_AREA} flex items-center justify-between gap-3 bg-muted px-4 text-left`}
      onClick={copy}
    >
      <span className="min-w-0 truncate font-semibold text-base tracking-wide">
        {shown}
      </span>
      <Icon
        aria-hidden="true"
        className={`size-5 shrink-0 ${copied ? "text-green-600" : "text-muted-foreground"}`}
      />
    </button>
  );
}

// コードの領域と「招待コードを発行」のボタンは、同じ高さ48px(メンバーの行と同じ)。
const INVITE_AREA = "h-12 w-full rounded-2xl";

// 招待コードの区画(管理者だけ)。見出しの右端に「無効化」(コードがあるとき)。コードがあれば領域(コピー)、無ければ同じ大きさの「招待コードを発行」。確認はしない。
function InviteRow({
  code,
  busy,
  onIssue,
  onDelete,
}: {
  code: string | null;
  busy: boolean;
  onIssue: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("teams");
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-3 flex items-center justify-between [&>h2]:mb-0">
        <SectionHeading id={headingId}>{t("inviteCode")}</SectionHeading>
        {code !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6"
            disabled={busy}
            onClick={onDelete}
          >
            {t("inviteCodeDelete")}
          </Button>
        )}
      </div>
      {code === null ? (
        <Button
          type="button"
          variant="outline"
          className={INVITE_AREA}
          disabled={busy}
          onClick={onIssue}
        >
          <Plus aria-hidden="true" />
          {t("inviteCodeIssue")}
        </Button>
      ) : (
        <InviteCodeCopy shown={formatInviteCode(code)} />
      )}
    </section>
  );
}

// チーム管理。設定の画面と同じ行(左揃え、間は線)で、「脱退」、その下に「チームを削除」(管理者だけ。どちらも赤字だけ)。どちらも確認ダイアログを開く。
function TeamActions({
  isAdmin,
  busy,
  onLeave,
  onDelete,
}: {
  isAdmin: boolean;
  busy: boolean;
  onLeave: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("teams");
  const headingId = useId();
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
    <section aria-labelledby={headingId}>
      <SectionHeading id={headingId}>{t("teamManagement")}</SectionHeading>
      <RowList>
        {action(t("leaveTeam"), onLeave)}
        {isAdmin && action(t("deleteTeam"), onDelete)}
      </RowList>
    </section>
  );
}

// 脱退とチームの削除が成功したら、戻る操作でこの画面に戻らないように、一覧へ置き換えで移る。
function useLeaveToList() {
  const router = useRouter();
  return () => router.replace(TEAMS_PATH);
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
  const commands = useTeamCommands();
  const toList = useLeaveToList();
  const error = failure?.place === "dialog" ? failure.text : null;
  // 確認ダイアログの無い操作(メンバーの行、招待コード)の失敗も、拒否と同じ形のダイアログで出す。
  const refused = dialog === "refused" || (dialog === null && error !== null);
  const common = {
    onOpenChange: (open: boolean) => {
      if (!open) closeDialog();
    },
    busy,
    error,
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
            () => commands.leaveTeam(team.id),
            toList,
            "dialog",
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
            () => commands.deleteTeam(team.id),
            toList,
            "dialog",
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
            <p className="text-destructive text-sm">{error}</p>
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
          void run(
            "changeMemberRole",
            () => commands.setMemberRole(team.id, selfId, "member"),
            undefined,
            "dialog",
          )
        }
      />
    </>
  );
}

// 招待コードの発行・削除の操作と、その失敗の表示。
function InviteSection({
  team,
  operations: { busy, run },
}: {
  team: Team;
  operations: Operations;
}) {
  const commands = useTeamCommands();
  const invite = (
    operation: "issueInviteCode" | "deleteInviteCode",
    send: () => Promise<TeamResult>,
  ) => void run(operation, send, undefined, "dialog");
  return (
    <InviteRow
      code={team.inviteCode}
      busy={busy}
      onIssue={() =>
        invite("issueInviteCode", () => commands.issueInviteCode(team.id))
      }
      onDelete={() =>
        invite("deleteInviteCode", () => commands.deleteInviteCode(team.id))
      }
    />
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
  const commands = useTeamCommands();
  const { team, selfId } = view;
  const { busy, run, openDialog } = operations;
  const isAdmin = isTeamAdmin(team, selfId);
  const memberRun = (
    operation: "changeMemberRole" | "removeMember",
    send: () => ReturnType<typeof commands.removeMember>,
  ) => void run(operation, send, undefined, "dialog");
  return (
    <>
      {isAdmin && <InviteSection team={team} operations={operations} />}
      <TeamMemberList
        team={team}
        selfId={selfId}
        busy={busy}
        onChangeRole={(userId: string, role: TeamRole) =>
          memberRun("changeMemberRole", () =>
            commands.setMemberRole(team.id, userId, role),
          )
        }
        onDemoteSelf={() =>
          isSoleAdmin(team, selfId)
            ? openDialog("refused", t("soleAdminFailure.changeMemberRole"))
            : openDialog("demoteSelf")
        }
        onRemove={(userId) =>
          memberRun("removeMember", () =>
            commands.removeMember(team.id, userId),
          )
        }
      />
      <TeamActions
        isAdmin={isAdmin}
        busy={busy}
        onLeave={() =>
          isSoleAdmin(team, selfId)
            ? openDialog("refused", t("soleAdminFailure.leaveTeam"))
            : openDialog("leave")
        }
        onDelete={() => openDialog("delete")}
      />
      <TeamDialogs view={view} operations={operations} />
    </>
  );
}
