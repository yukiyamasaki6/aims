import { useTranslations } from "next-intl";
import { AppLink, BACK_CONTROL_CLASS, BackIcon } from "@/shell";

// 戻り先の画面へ移るリンク。左矢印だけを表示し、読み上げの名前は「戻る」にする。
export function BackLink({ to }: { to: string }) {
  const t = useTranslations("rounds");
  return (
    <AppLink href={to} aria-label={t("back")} className={BACK_CONTROL_CLASS}>
      <BackIcon />
    </AppLink>
  );
}
