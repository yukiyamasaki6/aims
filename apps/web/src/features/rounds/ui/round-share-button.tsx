import { Share2 } from "lucide-react";
import { useTranslations } from "next-intl";

// スコアカードの共有のボタン。押すと所有者のダイアログを開く。
export function RoundShareButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("rounds");
  return (
    <button
      type="button"
      aria-label={t("roundShareLabel")}
      data-testid="round-share-trigger"
      className="cursor-pointer p-1"
      onClick={onClick}
    >
      <Share2 className="size-6" />
    </button>
  );
}
