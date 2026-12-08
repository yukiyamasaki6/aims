import { ArrowLeftRight } from "lucide-react";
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

// 射手の表と「共有中」の列を区切る縦線と、中央の図柄。装飾で、読み上げない。
// 縦線は、1行目の上端(見出し32pxと行の余白4px)から下端まで引き、図柄の所で切る。
function ExchangeMark() {
  return (
    <div
      aria-hidden="true"
      className="flex w-6 shrink-0 flex-col items-center pt-9 text-muted-foreground"
    >
      <span className="w-px flex-1 bg-border" />
      <span className="flex h-8 shrink-0 items-center">
        <ArrowLeftRight className="size-4" />
      </span>
      <span className="w-px flex-1 bg-border" />
    </div>
  );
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
    <div className="flex min-h-0 w-full flex-1">
      <ShooterTable
        owners={shown}
        disabled={disabled}
        onChange={(userId, shooterNumber) =>
          void model.setNumber(userId, shooterNumber)
        }
      />
      <ExchangeMark />
      <OwnerColumn owners={shown} disabled={disabled} onAdd={onAdd} />
    </div>
  );
}
