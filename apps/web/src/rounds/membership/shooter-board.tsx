import { useState } from "react";
import type { RoundOwner } from "../rules";
import { ownersWithNumber } from "./member-outcome";
import { ShooterTable } from "./shooter-table";
import type { RoundMembersModel } from "./use-member-operations";

// 番号の変更が効いた後、取り直しが届くまで表示する変更。`base`は変更の前の所有者の並びで、所有者が変わったら(取り直しが届いたら)使わない。
type Held = { userId: string; shooterNumber: number | null; base: string };

const signatureOf = (owners: readonly RoundOwner[]) =>
  owners.map((o) => `${o.user_id}:${o.shooter_number}`).join(",");

// 射手を登録の画面の本体。操作の応答までは、変更を反映した所有者を示し、応答の後は、裏の取り直しが届くまで効いた変更を示す。
export function ShooterBoard({
  model,
  owners,
}: {
  model: RoundMembersModel;
  owners: RoundOwner[];
}) {
  const { pending } = model;
  const [held, setHeld] = useState<Held | null>(null);
  const base = signatureOf(owners);
  const current =
    held?.base === base
      ? ownersWithNumber(owners, held.userId, held.shooterNumber)
      : owners;
  const shown =
    pending?.operation === "setNumber"
      ? ownersWithNumber(current, pending.userId, pending.shooterNumber)
      : current;
  async function change(userId: string, shooterNumber: number | null) {
    const outcome = await model.setNumber(userId, shooterNumber);
    const applied =
      outcome?.write.status === "ok" && outcome.write.data.applied;
    setHeld(applied ? { userId, shooterNumber, base } : null);
  }
  return (
    <ShooterTable
      owners={shown}
      disabled={pending !== null}
      onChange={(userId, shooterNumber) => void change(userId, shooterNumber)}
    />
  );
}
