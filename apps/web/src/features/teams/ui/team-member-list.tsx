import { Check, ChevronDown, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { SectionHeading } from "@/components/section-heading";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  canRemoveMember,
  isTeamAdmin,
  type Team,
  type TeamMember,
  type TeamRole,
} from "../domain/team";

const ROLES: TeamRole[] = ["admin", "member"];

// 権限の表示。自分が管理者のときは、選ぶと権限を切り替えるプルダウン。そうでなければ、押せない文字。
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
  const current = t(`memberRole.${member.role}`);
  if (!canChange) {
    return (
      <span className="shrink-0 px-2.5 text-[0.8rem] text-muted-foreground">
        {current}
      </span>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("memberRoleLabel", { name: member.name, role: current })}
        disabled={busy}
        className={buttonVariants({ variant: "ghost", size: "sm" })}
      >
        {current}
        <ChevronDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {ROLES.map((role) => (
          <DropdownMenuItem
            key={role}
            className="flex items-center gap-1"
            onClick={() => onSelect(role)}
          >
            {role === member.role ? (
              <Check aria-hidden="true" className="size-4" />
            ) : (
              <span aria-hidden="true" className="size-4" />
            )}
            {t(`memberRole.${role}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// 行の一番右のメニュー。項目は「チームから除外」だけ。
function RemoveMenu({
  member,
  busy,
  onRemove,
}: {
  member: TeamMember;
  busy: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("teams");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("memberMenuLabel", { name: member.name })}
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

// メンバーの行。名前、自分の印と、右に寄せた権限とメニュー。管理者が見るとき、メニューの無い行には同じ幅の空き箱を置き、権限を縦に揃える。
function MemberRow({
  team,
  selfId,
  member,
  busy,
  onChangeRole,
  onDemoteSelf,
  onRemove,
}: {
  team: Team;
  selfId: string;
  member: TeamMember;
  busy: boolean;
} & Handlers) {
  const t = useTranslations("teams");
  const isSelf = member.userId === selfId;
  const viewerIsAdmin = isTeamAdmin(team, selfId);
  const select = (role: TeamRole) => {
    if (role === member.role) return;
    if (isSelf && role === "member") return onDemoteSelf();
    onChangeRole(member.userId, role);
  };
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-2 px-3">
      <span className="min-w-0 truncate text-sm">{member.name}</span>
      {isSelf && (
        <span className="shrink-0 text-muted-foreground text-sm">
          {t("selfMark")}
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <MemberRole
          member={member}
          canChange={viewerIsAdmin}
          busy={busy}
          onSelect={select}
        />
        {canRemoveMember(team, selfId, member.userId) ? (
          <RemoveMenu
            member={member}
            busy={busy}
            onRemove={() => onRemove(member.userId)}
          />
        ) : (
          viewerIsAdmin && (
            <span aria-hidden="true" className="size-9 shrink-0" />
          )
        )}
      </div>
    </li>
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
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-3 flex items-baseline gap-2 [&>h2]:mb-0">
        <SectionHeading id={headingId}>{t("members")}</SectionHeading>
        <span className="text-muted-foreground text-sm">
          {t("memberCount", { count: String(team.members.length) })}
        </span>
      </div>
      <ul className="divide-y border-y">
        {team.members.map((member) => (
          <MemberRow
            key={member.userId}
            team={team}
            selfId={selfId}
            member={member}
            busy={busy}
            {...handlers}
          />
        ))}
      </ul>
    </section>
  );
}
