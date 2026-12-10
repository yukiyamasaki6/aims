// 「チーム」「ユーザー」の条件の選択肢の読み方。選択肢は、チームのメンバーの照会(`teams`の`fetchPeople`)の値である。
import type { People, PeopleTeam } from "@/teams";

// 自分の名前。所属するチームのメンバーから得る(チームに所属するのは名前を決めた利用者だけ)。所属するチームが無ければnull。
export function selfNameOf({ selfId, teams }: People): string | null {
  for (const team of teams) {
    const self = team.members.find((member) => member.id === selfId);
    if (self) return self.name;
  }
  return null;
}

// チームのメンバー全員のID。チームを選んだときの選択の初期値。
export function memberIdsOf(team: PeopleTeam): string[] {
  return team.members.map((member) => member.id);
}

// 利用者1人のチェックを押した後の選択。
export function toggleOwner(ownerIds: readonly string[], id: string): string[] {
  return ownerIds.includes(id)
    ? ownerIds.filter((other) => other !== id)
    : [...ownerIds, id];
}
