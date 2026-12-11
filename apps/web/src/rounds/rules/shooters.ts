import type { RoundOwner } from "./round";

// 射手の番号は1〜4で、選択欄の候補と射手の表の行は常にこの全部である。範囲はサーバーの表の制約も検査する。
export const SHOOTER_NUMBERS: readonly number[] = [1, 2, 3, 4];

// `userId`の番号を`shooterNumber`にした後の所有者。同じ番号を持つほかの所有者は、番号を持たなくなる(サーバーの`set_round_owner_number`と同じ規則)。
export function ownersWithNumber(
  owners: readonly RoundOwner[],
  userId: string,
  shooterNumber: number | null,
): RoundOwner[] {
  return owners.map((owner) => {
    if (owner.user_id === userId) {
      return { ...owner, shooter_number: shooterNumber };
    }
    return shooterNumber !== null && owner.shooter_number === shooterNumber
      ? { ...owner, shooter_number: null }
      : owner;
  });
}
