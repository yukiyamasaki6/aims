import type { Tables } from "@/types/supabase";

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
  selfId: string,
): HistoryPeople {
  const teams = rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      members: row.team_members
        .map((member) => ({ id: member.user_id, name: member.users.name }))
        .sort(memberOrder(selfId)),
    }))
    .sort(byName);
  return { selfId, teams };
}

// 自分の名前。所属するチームのメンバーから得る(チームに所属するのは名前を決めた利用者だけ)。所属するチームが無ければnull。
export function selfNameOf({ selfId, teams }: HistoryPeople): string | null {
  for (const team of teams) {
    const self = team.members.find((member) => member.id === selfId);
    if (self) return self.name;
  }
  return null;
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
