// 「チーム」「ユーザー」の条件の選択肢の読み方。選択肢は、所属するチームの一覧(`teams`の`useTeamList`)の値である。
import type { PeopleTeam } from "@/teams";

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
