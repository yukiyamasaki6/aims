// チームのメンバーの照会の値。所属するチームごとのメンバーを、ほかの能力(所有者の候補、履歴の条件)へ渡す。
import type { Tables } from "@/database-types";

// チームの問い合わせが返す1行。列は生成型から導く。チームに所属するのは名前を決めた利用者だけのため、名前はnullでない。
export type ServerPeopleTeam = Pick<Tables<"teams">, "id" | "name"> & {
  team_members: (Pick<Tables<"team_members">, "user_id"> & {
    users: { name: NonNullable<Tables<"users">["name"]> };
  })[];
};

export type Person = { id: string; name: string };

export type PeopleTeam = {
  id: string;
  name: string;
  // 自分を含む。自分が先頭で、ほかは名前の昇順。
  members: Person[];
};

// 所属するチーム(名前の昇順)ごとのメンバーと、自分のID。
export type People = {
  selfId: string;
  teams: PeopleTeam[];
};

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, "ja");
}

// メンバーの並び。自分が先頭で、ほかは名前の昇順。
function memberOrder(selfId: string) {
  return (a: Person, b: Person) =>
    Number(b.id === selfId) - Number(a.id === selfId) || byName(a, b);
}

// 所属する全チームのメンバー。複数のチームにいる人は1回だけで、並びはチームの中と同じである。
export function allMembersOf({ selfId, teams }: People): Person[] {
  const members = new Map(
    teams.flatMap((team) => team.members).map((member) => [member.id, member]),
  );
  return [...members.values()].sort(memberOrder(selfId));
}

export function peopleOf(
  rows: readonly ServerPeopleTeam[],
  selfId: string,
): People {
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
