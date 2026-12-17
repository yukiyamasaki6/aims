// 約束の正本：文言の一覧(名前空間、キー、日本語の文)。importを持たないデータで、i18nとテストの補助が読む。画面は、一覧をimportせず、文言のライブラリの型を通してキーで読む。
import { auth } from "./auth";
import { contact } from "./contact";
import { introduction } from "./introduction";
import { invitation } from "./invitation";
import { legal } from "./legal";
import { navigation } from "./navigation";
import { notice } from "./notice";
import { profile } from "./profile";
import { rounds } from "./rounds";
import { settings } from "./settings";
import { shared } from "./shared";
import { teams } from "./teams";

export const messages = {
  auth,
  rounds,
  introduction,
  navigation,
  notice,
  settings,
  teams,
  shared,
  invitation,
  profile,
  legal,
  contact,
} as const;
