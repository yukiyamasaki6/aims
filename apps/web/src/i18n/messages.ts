import type { IntlConfig } from "next-intl";
import { screenMessages } from "@/components/screen-messages";
import { authMessages } from "@/features/auth/ui/auth-messages";
import { introductionMessages } from "@/features/introduction/ui/introduction-messages";
import { navigationMessages } from "@/features/navigation/ui/navigation-messages";
import { noticeMessages } from "@/features/notice/ui/notice-messages";
import { roundsMessages } from "@/features/rounds/ui/rounds-messages";
import { settingsMessages } from "@/features/settings/ui/settings-messages";
import { teamsMessages } from "@/features/teams/ui/teams-messages";

const locale = "ja";

// 名前空間ごとに、各機能の文言の一覧(ja)を集める。新しい一覧は、ここへ名前空間として足す。
const messages = {
  auth: authMessages.ja,
  rounds: roundsMessages.ja,
  introduction: introductionMessages.ja,
  navigation: navigationMessages.ja,
  notice: noticeMessages.ja,
  settings: settingsMessages.ja,
  teams: teamsMessages.ja,
  shared: screenMessages.ja,
} as const;

declare module "next-intl" {
  interface AppConfig {
    // biome-ignore lint/style/useNamingConvention: next-intlが定める型の登録の名前
    Locale: typeof locale;
    // biome-ignore lint/style/useNamingConvention: next-intlが定める型の登録の名前
    Messages: typeof messages;
  }
}

// 文言の日時(お知らせの発行日時)は、端末によらず日本時間で示す。
export const intlConfig = {
  locale,
  messages,
  timeZone: "Asia/Tokyo",
} as const satisfies IntlConfig;
