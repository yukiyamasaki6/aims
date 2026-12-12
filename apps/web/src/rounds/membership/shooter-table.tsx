"use client";

import { useTranslations } from "next-intl";
import { NullableSelect } from "@/ui";
import { type RoundOwner, SHOOTER_NUMBERS } from "../rules";
import { useOwnerName } from "./use-owner-name";

// 高さ32pxの見出しと、その下の高さ40pxの行の並び。
const ROW_CLASS = "flex h-10 items-center";

// 射手の表。行ごとの選択欄で、その番号の所有者を選ぶ。選んだ所有者の前の番号と、その番号の前の持ち主はサーバーが外す。「未登録」を選ぶと、その番号の持ち主から番号を外す。
export function ShooterTable({
  owners,
  disabled,
  onChange,
}: {
  owners: RoundOwner[];
  disabled: boolean;
  onChange: (userId: string, shooterNumber: number | null) => void;
}) {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
  const options = owners.map((owner) => ({
    value: owner.user_id,
    label: nameOf(owner),
  }));
  return (
    <div className="flex w-full min-w-0 flex-col">
      <div
        aria-hidden="true"
        className="flex h-8 shrink-0 items-center font-semibold text-sm"
      >
        {t("membersShooterColumn")}
      </div>
      <table
        aria-label={t("membersShooterColumn")}
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
      >
        <colgroup>
          <col className="w-6" />
          <col />
        </colgroup>
        <tbody>
          {SHOOTER_NUMBERS.map((number) => {
            const holder = owners.find((o) => o.shooter_number === number);
            return (
              <tr key={number}>
                <th
                  scope="row"
                  className="p-0 text-center font-normal text-muted-foreground text-sm tabular-nums"
                >
                  {number}
                </th>
                <td className="p-0">
                  <div className={ROW_CLASS}>
                    <NullableSelect
                      label={t("membersShooterColumn")}
                      labelHidden
                      noneLabel={t("membersUnassigned")}
                      disabled={disabled}
                      options={options}
                      value={holder?.user_id ?? null}
                      onChange={(userId) => {
                        if (userId !== null) onChange(userId, number);
                        else if (holder) onChange(holder.user_id, null);
                      }}
                      testId={`shooter-slot-select-${number}`}
                      className="w-full min-w-0"
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
