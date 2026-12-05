import { useTranslations } from "next-intl";
import { BACK_CONTROL_CLASS, BackIcon } from "@/components/back-control";
import { SETTINGS_ACCOUNT_HASH } from "@/routes";

// 設定パネルの分類「アカウント」へ戻るリンク。押下は既定の動作を止めて、onBack(設定パネルの移る操作)を呼ぶ。
// disabledの間は、リンクではない要素にして、押下もフォーカスも受けない。
export function SettingsBackLink({
  disabled,
  onBack,
}: {
  disabled: boolean;
  onBack: () => void;
}) {
  const t = useTranslations("auth");
  const content = (
    <>
      <BackIcon />
      <span className="sr-only">{t("back")}</span>
    </>
  );
  if (disabled) {
    return (
      <span aria-disabled="true" className={BACK_CONTROL_CLASS}>
        {content}
      </span>
    );
  }
  return (
    <a
      href={SETTINGS_ACCOUNT_HASH}
      onClick={(event) => {
        event.preventDefault();
        onBack();
      }}
      className={BACK_CONTROL_CLASS}
    >
      {content}
    </a>
  );
}
