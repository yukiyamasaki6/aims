// チームの問い合わせと書き込みの偽物。内容をメモリに持ち、書き込みの成功を次の読み込みに反映する。
// 拒否の規則(認可、管理者の検査)は持たない。失敗は、テストが各メソッドの戻り値で与える。
import { vi } from "vitest";
import type { QueryOutcome } from "@/shared/fetching/fetch-result";
import type { ServerTeam, TeamRole, TeamWrite } from "../domain/team";
import type { TeamGateway } from "./team-commands";

export type FakeTeam = {
  id: string;
  name: string;
  inviteCode: string | null;
  members: { userId: string; name: string; role: TeamRole }[];
};

type State = {
  selfId?: string;
  userName?: string | null;
  teams?: FakeTeam[];
};

const ok = <T>(data: T): QueryOutcome<T> => ({ status: "ok", data });
// 届いて効いた書き込み。
export const done = <T>(data: T): QueryOutcome<TeamWrite<T>> =>
  ok({ status: "ok", data });

// 届いて、拒否された書き込み。
export const refused = (
  status: "sole-admin" | "no-match",
): QueryOutcome<TeamWrite<never>> => ok({ status });

export function createFakeTeamGateway(initial: State = {}) {
  const selfId = initial.selfId ?? "user-1";
  let userName = initial.userName === undefined ? "佐藤" : initial.userName;
  let teams = structuredClone(initial.teams ?? []);
  let created = 0;
  const find = (teamId: string) => teams.find((team) => team.id === teamId);
  const isMember = (team: FakeTeam, userId: string) =>
    team.members.some((member) => member.userId === userId);
  const change = (teamId: string, edit: (team: FakeTeam) => FakeTeam) => {
    teams = teams.map((team) => (team.id === teamId ? edit(team) : team));
    return done(null);
  };

  // 呼び出し元が所属していないチームは読めない。招待コードは管理者だけが読める。
  const rowOf = (teamId: string): ServerTeam | null => {
    const team = find(teamId);
    if (!team || !isMember(team, selfId)) return null;
    const owns = team.members.some(
      (member) => member.userId === selfId && member.role === "admin",
    );
    return {
      id: team.id,
      name: team.name,
      team_invites:
        owns && team.inviteCode !== null ? { code: team.inviteCode } : null,
      team_members: team.members.map((member) => ({
        user_id: member.userId,
        role: member.role,
        users: { name: member.name },
      })),
    };
  };

  const addSelf = (team: FakeTeam, role: TeamRole) => ({
    ...team,
    members: [...team.members, { userId: selfId, name: userName ?? "", role }],
  });

  const gateway = {
    userName: vi.fn<TeamGateway["userName"]>(async () => ok(userName)),
    teams: vi.fn<TeamGateway["teams"]>(async () =>
      ok(
        teams
          .filter((team) => isMember(team, selfId))
          .map(({ id, name }) => ({ id, name })),
      ),
    ),
    team: vi.fn<TeamGateway["team"]>(async (teamId) => ok(rowOf(teamId))),
    updateUserName: vi.fn<TeamGateway["updateUserName"]>(async (_id, name) => {
      userName = name;
      teams = teams.map((team) => ({
        ...team,
        members: team.members.map((member) =>
          member.userId === selfId ? { ...member, name } : member,
        ),
      }));
      return done(null);
    }),
    // IDはDBが決める。作った順に new-team-1、new-team-2 とする。
    createTeam: vi.fn<TeamGateway["createTeam"]>(async (name) => {
      created += 1;
      const team = {
        id: `new-team-${created}`,
        name,
        inviteCode: null,
        members: [],
      };
      teams = [...teams, addSelf(team, "admin")];
      return done(team.id);
    }),
    joinTeam: vi.fn<TeamGateway["joinTeam"]>(async (inviteCode) => {
      const joined = teams.find((team) => team.inviteCode === inviteCode);
      if (!joined) return ok({ status: "no-match" });
      change(joined.id, (team) => addSelf(team, "member"));
      return done(joined.id);
    }),
    renameTeam: vi.fn<TeamGateway["renameTeam"]>(async (teamId, name) =>
      change(teamId, (team) => ({ ...team, name })),
    ),
    deleteTeam: vi.fn<TeamGateway["deleteTeam"]>(async (teamId) => {
      teams = teams.filter((team) => team.id !== teamId);
      return done(null);
    }),
    issueInviteCode: vi.fn<TeamGateway["issueInviteCode"]>(async (teamId) =>
      change(teamId, (team) => ({ ...team, inviteCode: "NEWCODE12345" })),
    ),
    deleteInviteCode: vi.fn<TeamGateway["deleteInviteCode"]>(async (teamId) =>
      change(teamId, (team) => ({ ...team, inviteCode: null })),
    ),
    removeMember: vi.fn<TeamGateway["removeMember"]>(async (teamId, userId) =>
      change(teamId, (team) => ({
        ...team,
        members: team.members.filter((member) => member.userId !== userId),
      })),
    ),
    setMemberRole: vi.fn<TeamGateway["setMemberRole"]>(
      async (teamId, userId, role) =>
        change(teamId, (team) => ({
          ...team,
          members: team.members.map((member) =>
            member.userId === userId ? { ...member, role } : member,
          ),
        })),
    ),
  } satisfies TeamGateway;

  return {
    gateway,
    // 送った書き込みの数。
    writes: () =>
      [
        gateway.updateUserName,
        gateway.createTeam,
        gateway.joinTeam,
        gateway.renameTeam,
        gateway.deleteTeam,
        gateway.issueInviteCode,
        gateway.deleteInviteCode,
        gateway.removeMember,
        gateway.setMemberRole,
      ].reduce((count, method) => count + method.mock.calls.length, 0),
    // 読み込みの問い合わせの数。
    reads: () =>
      [gateway.userName, gateway.teams, gateway.team].reduce(
        (count, method) => count + method.mock.calls.length,
        0,
      ),
    // 別の端末での変更を表す。
    removeTeam(teamId: string) {
      teams = teams.filter((team) => team.id !== teamId);
    },
  };
}
