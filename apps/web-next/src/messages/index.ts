// 約束の正本：文言の一覧(名前空間、キー、日本語の文)。importを持たないデータで、i18nとテストの補助が読む。画面は、一覧をimportせず、文言のライブラリの型を通してキーで読む。
// 名前空間、キー、文は、旧い側の一覧と同じに保つ(例外は、プリセット名の上限の文の1つ)。
import { auth } from "./auth";
import { introduction } from "./introduction";
import { navigation } from "./navigation";
import { notice } from "./notice";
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
} as const;
