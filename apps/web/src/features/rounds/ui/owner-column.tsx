import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RoundOwner } from "../domain/scorecard-types";
import { COLUMN_CLASS, HEADING_CLASS, ROW_CLASS } from "./shooter-board-styles";
import { useOwnerName } from "./use-owner-name";

// 所有者全員を縦に並べる列(画面の見出しは「共有中」)。入らない分は列の中でスクロールする。見出しは固定し、見出しの右の「追加」でラウンド共有のダイアログを開く。
export function OwnerColumn({
  owners,
  onAdd,
}: {
  owners: RoundOwner[];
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
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {owners.map((owner) => (
          <li key={owner.user_id} className={cn(ROW_CLASS, "text-sm")}>
            <span className="truncate">{nameOf(owner)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
