import type { IntlConfig } from "next-intl";
import { messages } from "@/messages";

const locale = "ja";

declare module "next-intl" {
  interface AppConfig {
    Locale: typeof locale;
    Messages: typeof messages;
  }
}

// 文言のライブラリへ渡す設定。文言の日時(お知らせの発行日時)は、端末によらず日本時間で示す。
export const intlConfig = {
  locale,
  messages,
  timeZone: "Asia/Tokyo",
} as const satisfies IntlConfig;
