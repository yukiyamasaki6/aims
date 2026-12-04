import type { RoundOwner } from "./scorecard-types";

// 射手の番号。射手の番号は1〜4で、選択欄の候補と射手の表の行は常にこの全部である。上限はDBも検査する。
export const SHOOTER_NUMBERS: readonly number[] = [1, 2, 3, 4];

// `userId`の番号を`shooterNumber`にした後の所有者。同じ番号を持つほかの所有者は、番号を持たなくなる。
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

// タグを置いた結果の番号の変更。`drag`はタグのある場所(射手の表か「共有中」の列)と所有者で、`to`は置き先の番号(nullは「共有中」の列)である。
// 所有者でないタグ、「共有中」の列のタグをその列に置く、番号が変わらない置き方はnull。
export function numberChangeOfDrop(
  owners: readonly RoundOwner[],
  drag: { kind: "slot" | "column"; userId: string },
  to: number | null,
): { userId: string; shooterNumber: number | null } | null {
  const owner = owners.find((o) => o.user_id === drag.userId);
  if (!owner || (to === null && drag.kind === "column")) return null;
  return to === owner.shooter_number
    ? null
    : { userId: drag.userId, shooterNumber: to };
}
