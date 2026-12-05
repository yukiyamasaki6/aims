import { useDroppable } from "@dnd-kit/core";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import { SHOOTER_NUMBERS } from "../domain/shooter-numbers";
import { DragTag } from "./owner-tag";
import {
  CELL_BODY_CLASS,
  CELL_CLASS,
  COLUMN_CLASS,
  FRAME_CLASS,
  HEADING_CLASS,
  OVER_CLASS,
} from "./tag-board-styles";
import { TagScrollArea } from "./tag-scroll-area";
import { useOwnerName } from "./use-owner-name";

// 射手の表の1行。番号を含む行全体が置き先で、持つ所有者がいれば、番号を外す「×」を持つそのタグを置く。
function NumberSlot({
  number,
  owner,
  disabled,
  onRemove,
}: {
  number: number;
  owner: RoundOwner | undefined;
  disabled: boolean;
  onRemove: (userId: string) => void;
}) {
  const t = useTranslations("rounds");
  const name = useOwnerName()(owner);
  const { setNodeRef, isOver } = useDroppable({ id: number });
  return (
    <tr
      ref={setNodeRef}
      data-testid={`shooter-slot-${number}`}
      className={cn(isOver && OVER_CLASS)}
    >
      {/* 見える表示はスコアの表の左の列と同じ数字だけにし、読み上げは「射手N」にする。 */}
      <th
        scope="row"
        className={cn(
          CELL_CLASS,
          "text-center text-muted-foreground text-sm tabular-nums",
        )}
      >
        <span aria-hidden="true">{number}</span>
        <span className="sr-only">
          {t("shooterLabel", { number: String(number) })}
        </span>
      </th>
      <td className={CELL_CLASS}>
        <div className={CELL_BODY_CLASS}>
          {owner ? (
            <DragTag
              data={{ kind: "slot", userId: owner.user_id, name }}
              disabled={disabled}
              remove={{
                label: t("membersRemoveNumber", {
                  number: String(number),
                  name,
                }),
                onClick: () => onRemove(owner.user_id),
              }}
            />
          ) : (
            <span className="px-2 text-muted-foreground text-sm">
              {t("membersUnassigned")}
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}

// 射手の表。タグを行へドラッグして番号を割り当て、タグの「×」で外す。見出しは固定する。
export function ShooterTable({
  owners,
  disabled,
  onRemove,
}: {
  owners: RoundOwner[];
  disabled: boolean;
  onRemove: (userId: string) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div className={COLUMN_CLASS}>
      <div
        aria-hidden="true"
        className={cn(HEADING_CLASS, "flex items-center")}
      >
        {t("membersShooterColumn")}
      </div>
      <div className={FRAME_CLASS}>
        <TagScrollArea testId="shooter-table-fade">
          <table
            aria-label={t("membersShooterColumn")}
            className="w-full table-fixed border-separate border-spacing-0 text-sm"
          >
            <colgroup>
              <col className="w-6" />
              <col />
            </colgroup>
            <tbody>
              {SHOOTER_NUMBERS.map((number) => (
                <NumberSlot
                  key={number}
                  number={number}
                  owner={owners.find((o) => o.shooter_number === number)}
                  disabled={disabled}
                  onRemove={onRemove}
                />
              ))}
            </tbody>
          </table>
        </TagScrollArea>
      </div>
    </div>
  );
}
