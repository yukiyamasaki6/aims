import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import {
  COLUMN_CLASS,
  FRAME_CLASS,
  HEADING_CLASS,
  ROW_CLASS,
  TAG_CLASS,
} from "./tag-board-styles";
import { TagScrollArea } from "./tag-scroll-area";
import { useOwnerName } from "./use-owner-name";

// 所有者全員を縦に並べる列(画面の見出しは「共有中」)。番号を持つ所有者は薄く示す。見出しは固定し、見出しの右の「追加」でラウンド共有のダイアログを開く。
export function OwnerColumn({
  owners,
  disabled,
  onAdd,
}: {
  owners: RoundOwner[];
  disabled: boolean;
  onAdd: () => void;
}) {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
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
      <div className={FRAME_CLASS}>
        <TagScrollArea testId="owner-column-fade">
          <ul data-testid="owner-column">
            {owners.map((owner) => (
              <li key={owner.user_id} className={ROW_CLASS}>
                <span
                  data-testid="owner-tag"
                  className={cn(
                    TAG_CLASS,
                    "px-2",
                    (disabled || owner.shooter_number !== null) && "opacity-50",
                  )}
                >
                  <span className="truncate">{nameOf(owner)}</span>
                </span>
              </li>
            ))}
          </ul>
        </TagScrollArea>
      </div>
    </section>
  );
}
