import { useTranslations } from "next-intl";

// 招待コードの発行・無効化の失敗の文言。通信できないときと、それ以外の失敗の2つで、ラウンドとチームに共通である。
export function useInviteFailureText() {
  const t = useTranslations("invitation");
  const shared = useTranslations("shared");
  return (operation: "issue" | "invalidate", failure: "offline" | "failed") => {
    if (failure === "offline") return shared("offline");
    return operation === "issue" ? t("issueFailed") : t("invalidateFailed");
  };
}
