import { useTranslations } from "next-intl";
import { AppLink } from "@/components/app-link";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";
import { cn } from "@/lib/utils";
import { originPathOf, type RoundOrigin } from "../domain/round-routes";

// 遷移元(ホームまたは履歴)へ戻るリンク。左矢印だけを表示し、読み上げ名は「戻る」とする。
export function BackLink({
  origin,
  className,
}: {
  origin: RoundOrigin;
  className?: string;
}) {
  const t = useTranslations("rounds");
  return (
    <AppLink
      href={originPathOf(origin)}
      className={cn(BACK_CONTROL_CLASS, className)}
    >
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </AppLink>
  );
}
