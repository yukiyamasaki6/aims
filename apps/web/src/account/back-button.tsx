import { useTranslations } from "next-intl";
import { BACK_CONTROL_CLASS, BackIcon } from "@/shell";

// 前の画面・段階へ戻るボタン(矢印だけを見せ、読み上げ名は「戻る」)。設定の項目の画面の見出しと、サインインのコード入力の段階が使う。
// disabled: 処理中など、押せない間。className: 置き場所に合わせた配置。
export function BackButton({
  onBack,
  disabled = false,
  className = "",
}: {
  onBack: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useTranslations("auth");
  return (
    <button
      type="button"
      onClick={onBack}
      disabled={disabled}
      className={`${BACK_CONTROL_CLASS} ${className}`}
    >
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </button>
  );
}
