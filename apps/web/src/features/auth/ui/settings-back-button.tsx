import { useTranslations } from "next-intl";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";

// 設定パネルの分類「アカウント」へ戻るボタン。disabledの間は押せない。
export function SettingsBackButton({
  disabled,
  onBack,
}: {
  disabled: boolean;
  onBack: () => void;
}) {
  const t = useTranslations("auth");
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onBack}
      className={BACK_CONTROL_CLASS}
    >
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </button>
  );
}
