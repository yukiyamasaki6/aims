import type { RoundOwner } from "./round";

// 射手の番号は1〜4で、選択欄の候補と射手の表の行は常にこの全部である。範囲はサーバーの表の制約も検査する。
export const SHOOTER_NUMBERS: readonly number[] = [1, 2, 3, 4];

// 射手の番号が表す所有者。番号はその番号を持つ所有者を表し、持つ所有者がいなければ番号だけの射手を表す(undefined)。
// 矢は番号だけを持つので、番号の持ち主が変わっても、外れても、矢の番号は変わらない。
export function ownerOfShooterNumber(
  owners: readonly RoundOwner[],
  shooterNumber: number,
): RoundOwner | undefined {
  return owners.find((owner) => owner.shooter_number === shooterNumber);
}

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
