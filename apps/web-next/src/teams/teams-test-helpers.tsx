// チームのテストの組み立て。手続き(`createTeams`)と取得の手続きは実物で、データベースの接続、サインインの状態、通信の可否、時計、画面の移動を偽物にする。
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { createContentFetcher, type SessionReading } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createManualClock,
  type FakeConnectivity,
} from "@/signals/signals-test-helpers";
import type { ServerPeopleTeam } from "./people";
import type { ServerTeam, TeamRole } from "./team";
import {
  PEOPLE_COLUMNS,
  TEAM_COLUMNS,
  TEAMS_COLUMNS,
  type TeamsDatabase,
} from "./team-queries";
import { createTeams } from "./teams";
import { TeamsProvider } from "./teams-context";

export const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

export type FakeTeam = {
  id: string;
  name: string;
  inviteCode: string | null;
  members: { userId: string; name: string; role: TeamRole }[];
};

export const ok = (data: unknown = null): DbResponse => ({
  data,
  error: null,
  status: 200,
});

// 届いて、サーバーが失敗にした応答(拒否の語彙に当たらない)。
export const FAILED: DbResponse = {
  data: null,
  error: { code: "XX000", message: "failed" },
  status: 500,
};

// 届いて、管理者が自分1人として拒否された応答。
export const SOLE_ADMIN_REFUSAL: DbResponse = {
  data: null,
  error: { code: "23514", message: "team_admin_required" },
  status: 400,
};

// 届いて、招待コードに一致するチームが無いとして拒否された応答。
export const NO_MATCH_REFUSAL: DbResponse = {
  data: null,
  error: { code: "PT409", message: "team_invite_code_unmatched" },
  status: 409,
};

// 送っている間に通信できなくなり、届かなかった応答。
export function offlineReply(connectivity: FakeConnectivity) {
  return async (): Promise<DbResponse> => {
    connectivity.goOffline();
    return { data: null, error: { message: "fetch failed" }, status: 0 };
  };
}

type Rpc = (args: never) => Promise<DbResponse>;

// チームの接続の偽物。内容をメモリに持ち、書き込みの成功を次の読み込みに反映する。自分は`user-1`。
// 拒否の規則(認可、管理者の検査)は持たない(加入の一致なしだけを返す)。失敗は、テストが各口の戻り値で与える。
function createFakeTeamsDatabase(
  initial: { teams?: FakeTeam[]; userName?: string | null } = {},
) {
  const selfId = "user-1";
  let userName = initial.userName === undefined ? "佐藤" : initial.userName;
  let teams = structuredClone(initial.teams ?? []);
  let created = 0;
  const isMember = (team: FakeTeam, userId: string) =>
    team.members.some((member) => member.userId === userId);
  const own = () => teams.filter((team) => isMember(team, selfId));
  const change = (teamId: string, edit: (team: FakeTeam) => FakeTeam) => {
    teams = teams.map((team) => (team.id === teamId ? edit(team) : team));
    return ok();
  };

  // 呼び出し元が所属していないチームは読めない。招待コードは管理者だけが読める。
  const rowOf = (teamId: string): ServerTeam | null => {
    const team = own().find((candidate) => candidate.id === teamId);
    if (!team) return null;
    const isAdmin = team.members.some(
      (member) => member.userId === selfId && member.role === "admin",
    );
    return {
      id: team.id,
      name: team.name,
      team_invites:
        isAdmin && team.inviteCode !== null ? { code: team.inviteCode } : null,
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

  // 読み込みの口。
  const reads = {
    userName: vi.fn(async (_userId: string) => ok({ name: userName })),
    teams: vi.fn(async () => ok(own().map(({ id, name }) => ({ id, name })))),
    team: vi.fn(async (teamId: string) => ok(rowOf(teamId))),
    people: vi.fn(async () =>
      ok(
        own().map(
          (team): ServerPeopleTeam => ({
            id: team.id,
            name: team.name,
            team_members: team.members.map((member) => ({
              user_id: member.userId,
              users: { name: member.name },
            })),
          }),
        ),
      ),
    ),
  };

  // 書き込みの口。関数の呼び出しは、関数の名前の口が引数を受ける。
  const writes = {
    updateUserName: vi.fn(async (_userId: string, name: string) => {
      userName = name;
      teams = teams.map((team) => ({
        ...team,
        members: team.members.map((member) =>
          member.userId === selfId ? { ...member, name } : member,
        ),
      }));
      return ok();
    }),
    // IDはDBが決める。作った順に new-team-1、new-team-2 とする。
    create_team: vi.fn(async ({ p_name }: { p_name: string }) => {
      created += 1;
      const team = {
        id: `new-team-${created}`,
        name: p_name,
        inviteCode: null,
        members: [],
      };
      teams = [...teams, addSelf(team, "admin")];
      return ok(team.id);
    }),
    join_team: vi.fn(async ({ p_invite_code }: { p_invite_code: string }) => {
      const joined = teams.find((team) => team.inviteCode === p_invite_code);
      if (!joined) return NO_MATCH_REFUSAL;
      change(joined.id, (team) => addSelf(team, "member"));
      return ok(joined.id);
    }),
    rename_team: vi.fn(
      async ({ p_team_id, p_name }: { p_team_id: string; p_name: string }) =>
        change(p_team_id, (team) => ({ ...team, name: p_name })),
    ),
    delete_team: vi.fn(async ({ p_team_id }: { p_team_id: string }) => {
      teams = teams.filter((team) => team.id !== p_team_id);
      return ok();
    }),
    issue_team_invite_code: vi.fn(
      async ({ p_team_id }: { p_team_id: string }) =>
        change(p_team_id, (team) => ({ ...team, inviteCode: "NEWCODE12345" })),
    ),
    delete_team_invite_code: vi.fn(
      async ({ p_team_id }: { p_team_id: string }) =>
        change(p_team_id, (team) => ({ ...team, inviteCode: null })),
    ),
    remove_team_member: vi.fn(
      async ({
        p_team_id,
        p_user_id,
      }: {
        p_team_id: string;
        p_user_id: string;
      }) =>
        change(p_team_id, (team) => ({
          ...team,
          members: team.members.filter((member) => member.userId !== p_user_id),
        })),
    ),
    set_team_member_role: vi.fn(
      async ({
        p_team_id,
        p_user_id,
        p_role,
      }: {
        p_team_id: string;
        p_user_id: string;
        p_role: TeamRole;
      }) =>
        change(p_team_id, (team) => ({
          ...team,
          members: team.members.map((member) =>
            member.userId === p_user_id ? { ...member, role: p_role } : member,
          ),
        })),
    ),
  };

  type Query = {
    table: string;
    columns: string;
    filters?: { value?: unknown }[];
  };
  const tableOf: Record<string, (query: Query) => Promise<DbResponse>> = {
    [TEAMS_COLUMNS]: () => reads.teams(),
    [TEAM_COLUMNS]: (query) => reads.team(String(query.filters?.[0]?.value)),
    [PEOPLE_COLUMNS]: () => reads.people(),
  };
  const database = {
    select: async (query: Query) =>
      query.table === "users"
        ? reads.userName(String(query.filters?.[0]?.value))
        : tableOf[query.columns](query),
    update: async (command: Query & { values: { name: string } }) =>
      writes.updateUserName(
        String(command.filters?.[0]?.value),
        command.values.name,
      ),
    rpc: async (name: keyof typeof writes, args: unknown) =>
      (writes[name] as unknown as Rpc)(args as never),
  } as unknown as TeamsDatabase;

  return {
    database,
    reads,
    writes,
    // 送った書き込みの数。
    writeCount: () =>
      Object.values(writes).reduce(
        (count, method) => count + method.mock.calls.length,
        0,
      ),
    // 読み込みの問い合わせの数。
    readCount: () =>
      Object.values(reads).reduce(
        (count, method) => count + method.mock.calls.length,
        0,
      ),
    // 別の端末での変更を表す。
    removeTeam(teamId: string) {
      teams = teams.filter((team) => team.id !== teamId);
    },
  };
}

// 利用者`user-1`(佐藤)が、指定した権限のチーム。相手は鈴木(もう一方の権限)。
export function teamWith(
  selfRole: TeamRole,
  overrides: Partial<FakeTeam> = {},
): FakeTeam {
  return {
    id: TEAM_ID,
    name: "朝練",
    inviteCode: null,
    members: [
      { userId: "user-1", name: "佐藤", role: selfRole },
      {
        userId: "user-2",
        name: "鈴木",
        role: selfRole === "admin" ? "member" : "admin",
      },
    ],
    ...overrides,
  };
}

type Fake = ReturnType<typeof createFakeTeamsDatabase>;

// 手続きを、偽の境界で組み立てる。
export function createTeamsRig(
  options: {
    teams?: FakeTeam[];
    userName?: string | null;
    offline?: boolean;
  } = {},
) {
  const clock = createManualClock(1000);
  const connectivity = createFakeConnectivity(options.offline);
  // テストが差し替える、今のサインインの状態。
  const session: { reading: SessionReading } = {
    reading: { status: "authenticated", userId: "user-1" },
  };
  const { sessionReader } = createFakeSignedInReader([
    async () => session.reading,
  ]);
  const fake = createFakeTeamsDatabase({
    teams: options.teams,
    userName: options.userName,
  });
  const navigation = createFakePageNavigation();
  const teams = createTeams({
    database: fake.database,
    content: createContentFetcher({ sessionReader, connectivity, clock }),
    pageNavigation: navigation.pageNavigation,
    connectivity,
  });
  return { ...fake, teams, clock, connectivity, session, navigation };
}

// 画面を、本物の手続きと偽の境界で描く。`arrange`は描画の前の偽物の準備。
export function renderWithTeams(
  screen: ReactNode,
  options: Parameters<typeof createTeamsRig>[0] = {},
  arrange: (rig: Fake & { connectivity: FakeConnectivity }) => void = () => {},
) {
  const rig = createTeamsRig(options);
  arrange(rig);
  const rendered = render(
    <TeamsProvider teams={rig.teams}>{screen}</TeamsProvider>,
    { wrapper: IntlTestProvider },
  );
  return { ...rendered, ...rig };
}

// 解決済みの非同期の処理と、その後の再描画を進める。
export const settle = () => act(async () => {});
