import type { Tables } from "@/types/supabase";
import type { HistoryInput } from "./history-view-state";

// チームの問い合わせが返す1行。列は生成型から導く。チームに所属するのは名前を決めた利用者だけのため、名前はnullでない。
export type ServerHistoryTeam = Pick<Tables<"teams">, "id" | "name"> & {
  team_members: (Pick<Tables<"team_members">, "user_id"> & {
    users: { name: NonNullable<Tables<"users">["name"]> };
  })[];
};

type HistoryPerson = { id: string; name: string };

export type HistoryTeam = {
  id: string;
  name: string;
  // 自分を含む。自分が先頭で、ほかは名前の昇順。
  members: HistoryPerson[];
};

// 点数一覧の「チーム」「ユーザー」の選択肢。所属するチーム(名前の昇順)ごとのメンバー。
export type HistoryPeople = {
  selfId: string;
  // 名前を決めていないときはnull。
  selfName: string | null;
  teams: HistoryTeam[];
};

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, "ja");
}

// メンバーの並び。自分が先頭で、ほかは名前の昇順。
function memberOrder(selfId: string) {
  return (a: HistoryPerson, b: HistoryPerson) =>
    Number(b.id === selfId) - Number(a.id === selfId) || byName(a, b);
}

// 所属する全チームのメンバー。複数のチームにいる人は1回だけで、並びはチームの中と同じである。
export function allMembersOf({
  selfId,
  teams,
}: HistoryPeople): HistoryTeam["members"] {
  const members = new Map(
    teams.flatMap((team) => team.members).map((member) => [member.id, member]),
  );
  return [...members.values()].sort(memberOrder(selfId));
}

export function historyPeopleOf(
  rows: readonly ServerHistoryTeam[],
  self: { id: string; name: string | null },
): HistoryPeople {
  const teams = rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      members: row.team_members
        .map((member) => ({ id: member.user_id, name: member.users.name }))
        .sort(memberOrder(self.id)),
    }))
    .sort(byName);
  return { selfId: self.id, selfName: self.name, teams };
}

// 選べないチームと利用者を選択から外す。チームが無い(脱退した)ときと、選んだ利用者が残らないときは、指定なしに戻す(チームを選んだときの利用者は1人以上)。外すものが無ければ、受けた入力値をそのまま返す。
export function historyInputWithin(
  input: HistoryInput,
  people: HistoryPeople,
): HistoryInput {
  if (input.teamId === null) {
    return input.ownerIds.length === 0 ? input : { ...input, ownerIds: [] };
  }
  const team = people.teams.find((candidate) => candidate.id === input.teamId);
  const members = new Set(team?.members.map((member) => member.id));
  const ownerIds = input.ownerIds.filter((id) => members.has(id));
  if (ownerIds.length === 0) return { ...input, teamId: null, ownerIds: [] };
  return ownerIds.length === input.ownerIds.length
    ? input
    : { ...input, ownerIds };
}

// チームのメンバー全員のID。チームを選んだときの選択の初期値。
export function memberIdsOf(team: HistoryTeam): string[] {
  return team.members.map((member) => member.id);
}

// 利用者1人のチェックを押した後の選択。
export function toggleOwner(ownerIds: readonly string[], id: string): string[] {
  return ownerIds.includes(id)
    ? ownerIds.filter((other) => other !== id)
    : [...ownerIds, id];
}
