import { useHeldChanges } from "@/ui";
import type { RoundOwner } from "../rules";
import { ownersWithNumber } from "./member-outcome";
import { ShooterTable } from "./shooter-table";
import type { RoundMembersModel } from "./use-member-operations";

type NumberChange = { userId: string; shooterNumber: number | null };

// 射手を登録の画面の本体。変更を送るときに、変更を反映した所有者を示し始め、効かなかった変更だけを取り下げる。効いた変更は、裏の取り直しが届くまで示し続ける。
export function ShooterBoard({
  model,
  owners,
}: {
  model: RoundMembersModel;
  owners: RoundOwner[];
}) {
  const { changes, hold } = useHeldChanges<NumberChange>(owners);
  const shown = changes.reduce(
    (all, { userId, shooterNumber }) =>
      ownersWithNumber(all, userId, shooterNumber),
    owners,
  );
  return (
    <ShooterTable
      owners={shown}
      onChange={(userId, shooterNumber) =>
        void hold({ userId, shooterNumber }, async () => {
          const write = await model.setNumber(userId, shooterNumber);
          return write.status === "ok" && write.data.applied;
        })
      }
    />
  );
}
