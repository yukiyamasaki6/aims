import type { SessionReader } from "@/features/auth";
import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import {
  normalizeInviteCode,
  type ServerTeam,
  sortedTeams,
  TEAM_TIMEOUT_MS,
  type TeamResult,
  type TeamRole,
  type TeamSummary,
  type TeamView,
  teamOf,
} from "../domain/team";

// チームの問い合わせと書き込みの約束。例外: 投げない(失敗は結果で返す)。
export type TeamGateway = {
  // 利用者の名前。決めていなければnull。
  userName(userId: string): Promise<TeamResult<string | null>>;
  // 呼び出し元が所属するチーム。
  teams(): Promise<TeamResult<TeamSummary[]>>;
  // 1つのチーム。呼び出し元が読めなければnull。
  team(teamId: string): Promise<TeamResult<ServerTeam | null>>;
  updateUserName(userId: string, name: string): Promise<TeamResult>;
  // 作成と加入は、チームのIDを返す。
  createTeam(teamId: string, name: string): Promise<TeamResult<string>>;
  joinTeam(inviteCode: string): Promise<TeamResult<string>>;
  renameTeam(teamId: string, name: string): Promise<TeamResult>;
  deleteTeam(teamId: string): Promise<TeamResult>;
  issueInviteCode(teamId: string): Promise<TeamResult>;
  deleteInviteCode(teamId: string): Promise<TeamResult>;
  removeMember(teamId: string, userId: string): Promise<TeamResult>;
  setMemberRole(
    teamId: string,
    userId: string,
    role: TeamRole,
  ): Promise<TeamResult>;
};

type Dependencies = {
  gateway: TeamGateway;
  sessionReader: SessionReader;
  connectivity: Pick<Connectivity, "isOffline">;
  clock: Clock;
  // 新しいIDの払い出し。
  ids: { next(): string };
};

const FAILED = { status: "failed" } as const;

// 手続きの開始からTEAM_TIMEOUT_MSで打ち切り、失敗にする。`expired`は打ち切った後に真になり、続きを呼ばないために使う。
function withinTeamTimeout<T>(
  clock: Clock,
  run: (expired: () => boolean) => Promise<TeamResult<T>>,
): Promise<TeamResult<T>> {
  return new Promise((resolve) => {
    let isExpired = false;
    const cancel = clock.after(TEAM_TIMEOUT_MS, () => {
      isExpired = true;
      resolve(FAILED);
    });
    run(() => isExpired)
      .catch(() => FAILED)
      .then((result) => {
        cancel();
        resolve(result);
      });
  });
}

// 通信できなければ送らず、サインインしている利用者を確かめてから実行する。利用者を確認できないときに通信できなくなっていれば、通信できないときと同じにする。未認証と、通信できるのに確認できないときは、送らずに失敗にする。
function perform<T>(
  { clock, connectivity, sessionReader }: Dependencies,
  run: (selfId: string, expired: () => boolean) => Promise<TeamResult<T>>,
): Promise<TeamResult<T>> {
  return withinTeamTimeout(clock, async (expired) => {
    if (connectivity.isOffline()) return { status: "offline" };
    const reading = await sessionReader.readSession();
    if (reading.status === "unknown" && connectivity.isOffline()) {
      return { status: "offline" };
    }
    if (reading.status !== "authenticated" || expired()) return FAILED;
    return run(reading.userId, expired);
  });
}

// 所属するチームを名前の昇順で返す。
async function readTeams(
  gateway: TeamGateway,
): Promise<TeamResult<TeamSummary[]>> {
  const result = await gateway.teams();
  if (result.status !== "ok") return result;
  return { status: "ok", data: sortedTeams(result.data) };
}

// 見つからないチームはnull。
async function readTeam(
  gateway: TeamGateway,
  selfId: string,
  teamId: string,
): Promise<TeamResult<TeamView | null>> {
  const result = await gateway.team(teamId);
  if (result.status !== "ok") return result;
  const row = result.data;
  return { status: "ok", data: row && { selfId, team: teamOf(row) } };
}

export type TeamCommands = ReturnType<typeof createTeamCommands>;

// チームの画面の読み込みと操作の手続き。
export function createTeamCommands(dependencies: Dependencies) {
  const { gateway, ids } = dependencies;
  const send = <T>(run: (selfId: string) => Promise<TeamResult<T>>) =>
    perform(dependencies, run);
  return {
    // 自分のユーザー名。決めていなければnull。
    loadUserName: () => send((selfId) => gateway.userName(selfId)),
    loadTeams: () => send(() => readTeams(gateway)),
    loadTeam: (teamId: string) =>
      send((selfId) => readTeam(gateway, selfId, teamId)),
    // 作成するチームのID。追加の画面を開いたときに払い出し、画面を離れるまで同じIDで送る。
    newTeamId: () => ids.next(),
    changeUserName: (name: string) =>
      send((selfId) => gateway.updateUserName(selfId, name)),
    createTeam: (input: { teamId: string; name: string }) =>
      send(() => gateway.createTeam(input.teamId, input.name)),
    joinTeam: (inviteCode: string) =>
      send(() => gateway.joinTeam(normalizeInviteCode(inviteCode))),
    renameTeam: (teamId: string, name: string) =>
      send(() => gateway.renameTeam(teamId, name)),
    deleteTeam: (teamId: string) => send(() => gateway.deleteTeam(teamId)),
    issueInviteCode: (teamId: string) =>
      send(() => gateway.issueInviteCode(teamId)),
    deleteInviteCode: (teamId: string) =>
      send(() => gateway.deleteInviteCode(teamId)),
    leaveTeam: (teamId: string) =>
      send((selfId) => gateway.removeMember(teamId, selfId)),
    removeMember: (teamId: string, userId: string) =>
      send(() => gateway.removeMember(teamId, userId)),
    setMemberRole: (teamId: string, userId: string, role: TeamRole) =>
      send(() => gateway.setMemberRole(teamId, userId, role)),
  };
}
