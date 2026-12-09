import type { RoundOwner } from "../domain/scorecard-types";
import { ownersWithNumber } from "../domain/shooter-numbers";
import { OwnerColumn } from "./owner-column";
import { ShooterTable } from "./shooter-table";
import type { RoundMembersModel } from "./use-round-members";

// 処理中の番号の変更を反映した所有者。画面の状態でなく、操作の後の所有者を示す。
function shownOwners(
  owners: RoundOwner[],
  pending: RoundMembersModel["pending"],
): RoundOwner[] {
  return pending?.operation === "setNumber"
    ? ownersWithNumber(owners, pending.userId, pending.shooterNumber)
    : owners;
}

// 射手を登録の画面の本体。射手の表と「共有中」の列を横に並べる。
export function ShooterBoard({
  model,
  owners,
  onAdd,
}: {
  model: RoundMembersModel;
  owners: RoundOwner[];
  onAdd: () => void;
}) {
  const { pending } = model;
  const shown = shownOwners(owners, pending);
  const disabled = pending !== null;
  return (
    <div className="flex min-h-0 w-full flex-1 gap-6">
      <ShooterTable
        owners={shown}
        disabled={disabled}
        onChange={(userId, shooterNumber) =>
          void model.setNumber(userId, shooterNumber)
        }
      />
      <OwnerColumn owners={shown} onAdd={onAdd} />
    </div>
  );
}
