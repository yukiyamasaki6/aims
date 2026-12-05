import type { IntlConfig, IntlError } from "next-intl";
import { screenMessages } from "@/components/screen-messages";
import { authMessages } from "@/features/auth/ui/auth-messages";
import { introductionMessages } from "@/features/introduction/ui/introduction-messages";
import { navigationMessages } from "@/features/navigation/ui/navigation-messages";
import { noticeMessages } from "@/features/notice/ui/notice-messages";
import { offlinePwaMessages } from "@/features/offline-pwa/ui/offline-pwa-messages";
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
  offlinePwa: offlinePwaMessages.ja,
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

// 見つからないとき、書式に失敗したときは、キーを利用者に出さず、空の文字列にする。
// 開発時だけ、console.errorで知らせる。
export const intlConfig = {
  locale,
  messages,
  getMessageFallback: () => "",
  onError: (error: IntlError) => {
    if (process.env.NODE_ENV !== "production") console.error(error);
  },
} as const satisfies IntlConfig;
