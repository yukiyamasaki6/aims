import { useDroppable } from "@dnd-kit/core";
import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import { DragTag } from "./owner-tag";
import {
  COLUMN_CLASS,
  FRAME_CLASS,
  HEADING_CLASS,
  OVER_CLASS,
  ROW_CLASS,
} from "./tag-board-styles";
import { COLUMN_ID } from "./tag-drop-targets";
import { TagScrollArea } from "./tag-scroll-area";
import { useOwnerName } from "./use-owner-name";

// 所有者全員を縦に並べる列(画面の見出しは「共有中」)。見出しは固定し、置き先はその下の領域の全体である。見出しの右の「追加」でラウンド共有のダイアログを開く。
export function OwnerColumn({
  owners,
  disabled,
  addRef,
  onAdd,
}: {
  owners: RoundOwner[];
  disabled: boolean;
  addRef: Ref<HTMLButtonElement>;
  onAdd: () => void;
}) {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
  const { setNodeRef, isOver } = useDroppable({ id: COLUMN_ID });
  return (
    <section className={COLUMN_CLASS}>
      <div
        className={cn(
          HEADING_CLASS,
          "flex items-center justify-between gap-1 whitespace-nowrap",
        )}
      >
        <h3>{t("membersColumn")}</h3>
        <Button
          ref={addRef}
          type="button"
          variant="outline"
          size="sm"
          data-testid="round-members-add"
          // 大きさを変えないため、線の幅は残して色だけを消す。
          className="border-transparent px-2"
          onClick={onAdd}
        >
          <UserPlus aria-hidden="true" />
          {t("membersAdd")}
        </Button>
      </div>
      <div ref={setNodeRef} className={cn(FRAME_CLASS, isOver && OVER_CLASS)}>
        <TagScrollArea highlighted={isOver} testId="owner-column-fade">
          <ul data-testid="owner-column">
            {owners.map((owner) => (
              <li key={owner.user_id} className={ROW_CLASS}>
                <DragTag
                  data={{
                    kind: "column",
                    userId: owner.user_id,
                    name: nameOf(owner),
                  }}
                  disabled={disabled}
                  fadedNumber={owner.shooter_number}
                />
              </li>
            ))}
          </ul>
        </TagScrollArea>
      </div>
    </section>
  );
}
