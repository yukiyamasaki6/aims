import { useTranslations } from "next-intl";
import { AppLink } from "@/components/app-link";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";
import { originPathOf, type RoundOrigin } from "../domain/round-routes";

// 遷移元(ホームまたは履歴)へ戻るリンク。左矢印だけを表示し、読み上げ名は「戻る」とする。
export function BackLink({ origin }: { origin: RoundOrigin }) {
  const t = useTranslations("rounds");
  return (
    <AppLink href={originPathOf(origin)} className={BACK_CONTROL_CLASS}>
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </AppLink>
  );
}
