import { useState } from "react";
import type { RoundOwner } from "../rules";
import { ownersWithNumber } from "./member-outcome";
import { ShooterTable } from "./shooter-table";
import type { RoundMembersModel } from "./use-member-operations";

// 番号の変更を送ってから、効いた後に取り直しが届くまで表示する変更。`base`は変更の前の所有者の並びで、所有者が変わったら(取り直しが届いたら)使わない。
type Held = { userId: string; shooterNumber: number | null; base: string };

const signatureOf = (owners: readonly RoundOwner[]) =>
  owners.map((o) => `${o.user_id}:${o.shooter_number}`).join(",");

// 射手を登録の画面の本体。変更を送るときに、変更を反映した所有者を示し始め、効かなかったときだけ取り下げる。効いた変更は、裏の取り直しが届くまで示し続ける。
export function ShooterBoard({
  model,
  owners,
}: {
  model: RoundMembersModel;
  owners: RoundOwner[];
}) {
  const [held, setHeld] = useState<Held | null>(null);
  const base = signatureOf(owners);
  const shown =
    held?.base === base
      ? ownersWithNumber(owners, held.userId, held.shooterNumber)
      : owners;
  async function change(userId: string, shooterNumber: number | null) {
    setHeld({ userId, shooterNumber, base });
    const write = await model.setNumber(userId, shooterNumber);
    if (write.status !== "ok" || !write.data.applied) setHeld(null);
  }
  return (
    <ShooterTable
      owners={shown}
      disabled={model.pending !== null}
      onChange={(userId, shooterNumber) => void change(userId, shooterNumber)}
    />
  );
}
