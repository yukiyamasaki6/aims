import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import { SHOOTER_NUMBERS } from "../domain/shooter-numbers";
import { NullableSelect } from "./nullable-select";
import {
  CELL_BODY_CLASS,
  CELL_CLASS,
  COLUMN_CLASS,
  HEADING_CLASS,
} from "./tag-board-styles";
import { useOwnerName } from "./use-owner-name";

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
    <div className={COLUMN_CLASS}>
      <div
        aria-hidden="true"
        className={cn(HEADING_CLASS, "flex items-center")}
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
              <tr key={number} data-testid={`shooter-slot-${number}`}>
                <th
                  scope="row"
                  className={cn(
                    CELL_CLASS,
                    "text-center text-muted-foreground text-sm tabular-nums",
                  )}
                >
                  {number}
                </th>
                <td className={CELL_CLASS}>
                  <div className={CELL_BODY_CLASS}>
                    <NullableSelect
                      label={t("shooterLabel", { number: String(number) })}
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
