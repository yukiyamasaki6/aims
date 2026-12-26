// 所属するチームとそのメンバーの一覧の値。レフトパネルの行と、点数一覧の「チーム」「ユーザー」の条件が使う。
import type { Tables } from "@/database-types";
import { byName } from "./team";

// チームの問い合わせが返す1行。列は生成型から導く。チームに所属するのは名前を決めた利用者だけのため、名前はnullでない。
export type ServerPeopleTeam = Pick<Tables<"teams">, "id" | "name"> & {
  team_members: (Pick<Tables<"team_members">, "user_id"> & {
    users: { name: NonNullable<Tables<"users">["name"]> };
  })[];
};

type Person = { id: string; name: string };

export type PeopleTeam = {
  id: string;
  name: string;
  // 自分を含む。自分が先頭で、ほかは名前の昇順。
  members: Person[];
};

// メンバーの並び。自分が先頭で、ほかは名前の昇順。
function memberOrder(selfId: string) {
  return (a: Person, b: Person) =>
    Number(b.id === selfId) - Number(a.id === selfId) || byName(a, b);
}

// 所属するチームの一覧。名前の昇順に並べる。
export function peopleTeamsOf(
  rows: readonly ServerPeopleTeam[],
  selfId: string,
): PeopleTeam[] {
  return rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      members: row.team_members
        .map((member) => ({ id: member.user_id, name: member.users.name }))
        .sort(memberOrder(selfId)),
    }))
    .sort(byName);
}
