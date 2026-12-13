import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SectionHeading,
  Select,
} from "@/ui";
import { isTeamAdmin, type Team, type TeamRole } from "./team";
import { MemberCountSkeleton, MemberRowsSkeleton } from "./team-skeletons";

type TeamMember = Team["members"][number];

const ROLES: TeamRole[] = ["admin", "member"];

// 権限の表示。自分が管理者のときは、選ぶと権限を切り替える選択欄。そうでなければ、押せない文字。
function MemberRole({
  member,
  canChange,
  busy,
  onSelect,
}: {
  member: TeamMember;
  canChange: boolean;
  busy: boolean;
  onSelect: (role: TeamRole) => void;
}) {
  const t = useTranslations("teams");
  if (!canChange) {
    return (
      <span className="shrink-0 px-2.5 text-[0.8rem] text-muted-foreground">
        {t(`memberRole.${member.role}`)}
      </span>
    );
  }
  return (
    <Select
      label={t("memberRoleLabel")}
      labelHidden
      disabled={busy}
      options={ROLES.map((role) => ({
        value: role,
        label: t(`memberRole.${role}`),
      }))}
      value={member.role}
      onChange={onSelect}
      className="w-28 shrink-0"
    />
  );
}

// 行の一番右のメニュー。項目は「チームから除外」だけ。
function RemoveMenu({
  busy,
  onRemove,
}: {
  busy: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("teams");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("memberMenuLabel")}
        disabled={busy}
        className="shrink-0 p-2 text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        <MoreHorizontal className="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          className="text-destructive data-[highlighted]:text-destructive"
          onClick={onRemove}
        >
          {t("removeMember")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Handlers = {
  onChangeRole: (userId: string, role: TeamRole) => void;
  onDemoteSelf: () => void;
  onRemove: (userId: string) => void;
};

// メンバーの行。名前と、右に寄せた権限とメニュー。管理者が見るとき、メニューの無い行には同じ幅の空き箱を置き、権限を縦に揃える。
function MemberRow({
  member,
  isSelf,
  viewerIsAdmin,
  busy,
  onChangeRole,
  onDemoteSelf,
  onRemove,
}: {
  member: TeamMember;
  isSelf: boolean;
  viewerIsAdmin: boolean;
  busy: boolean;
} & Handlers) {
  const select = (role: TeamRole) => {
    if (role === member.role) return;
    if (isSelf && role === "member") return onDemoteSelf();
    onChangeRole(member.userId, role);
  };
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-2 px-3">
      <span className="min-w-0 truncate text-sm">{member.name}</span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <MemberRole
          member={member}
          canChange={viewerIsAdmin}
          busy={busy}
          onSelect={select}
        />
        {/* 「チームから除外」のメニューは、管理者が見るときの、自分以外の行に出す。 */}
        {viewerIsAdmin && !isSelf ? (
          <RemoveMenu busy={busy} onRemove={() => onRemove(member.userId)} />
        ) : (
          viewerIsAdmin && (
            <span aria-hidden="true" className="size-9 shrink-0" />
          )
        )}
      </div>
    </li>
  );
}

// メンバーの区画の見出し(人数を添える)。人数の場所には、読み込み中は棒を置く。
function MemberSection({
  count,
  children,
}: {
  count: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("teams");
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-2 [&>h2]:mb-0">
        <SectionHeading>{t("members")}</SectionHeading>
        <span className="text-muted-foreground text-sm">{count}</span>
      </div>
      {children}
    </section>
  );
}

// 読み込み中のメンバーの区画。見出しを描き、人数と行の場所だけを棒にする。
export function TeamMembersLoading() {
  return (
    <MemberSection count={<MemberCountSkeleton />}>
      <MemberRowsSkeleton />
    </MemberSection>
  );
}

// メンバーの区画。
export function TeamMemberList({
  team,
  selfId,
  busy,
  ...handlers
}: {
  team: Team;
  selfId: string;
  busy: boolean;
} & Handlers) {
  const t = useTranslations("teams");
  const viewerIsAdmin = isTeamAdmin(team, selfId);
  return (
    <MemberSection
      count={t("memberCount", { count: String(team.members.length) })}
    >
      <ul className="divide-y border-y">
        {team.members.map((member) => (
          <MemberRow
            key={member.userId}
            member={member}
            isSelf={member.userId === selfId}
            viewerIsAdmin={viewerIsAdmin}
            busy={busy}
            {...handlers}
          />
        ))}
      </ul>
    </MemberSection>
  );
}
