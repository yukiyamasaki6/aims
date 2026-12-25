// 設定パネルの表示とURLのハッシュの対応、ブラウザの履歴に積む状態の規則。
// 表示はハッシュだけから決める。パネルが積む履歴の項目は、起点からの段数を状態に持つ。
import {
  CHANGE_EMAIL_HASH,
  CHANGE_USER_NAME_HASH,
  DELETE_ACCOUNT_HASH,
  SETTINGS_ACCOUNT_HASH,
  SETTINGS_CONTACT_HASH,
  SETTINGS_HASH,
  SETTINGS_LEGAL_HASH,
  SETTINGS_NOTICES_HASH,
} from "@/routes";

// 項目の画面の表示。中身は入口が渡す(枠は、ハッシュと履歴の積み方だけを知る)。
export type SettingsItemView = "user-name" | "email" | "delete-account";

// 設定パネルの表示。分類「アカウント」か、その項目の画面か、分類「お知らせ」か、分類「規約」か、分類「お問い合わせ」。
export type SettingsView =
  | "account"
  | "notices"
  | "legal"
  | "contact"
  | SettingsItemView;

const HASH_OF_VIEW: Record<SettingsView, string> = {
  account: SETTINGS_ACCOUNT_HASH,
  notices: SETTINGS_NOTICES_HASH,
  legal: SETTINGS_LEGAL_HASH,
  contact: SETTINGS_CONTACT_HASH,
  "user-name": CHANGE_USER_NAME_HASH,
  email: CHANGE_EMAIL_HASH,
  "delete-account": DELETE_ACCOUNT_HASH,
};

// ハッシュが表す設定パネルの表示。
// view: 開く表示。閉じているときはnull。
// normalize: ハッシュを表示のハッシュへ書き換える要否(`#settings`、`#settings/`で始まる存在しない分類・項目)。
type SettingsLocation = {
  view: SettingsView | null;
  normalize: boolean;
};

const CLOSED: SettingsLocation = { view: null, normalize: false };

// ハッシュ(`location.hash`の形。無いときは空文字)から表示を返す。
// `#settings`でも`#settings/`で始まるものでもないハッシュ(`#settingsfoo`など)は閉じている。
export function settingsLocationOf(hash: string): SettingsLocation {
  if (hash !== SETTINGS_HASH && !hash.startsWith(`${SETTINGS_HASH}/`))
    return CLOSED;
  const view = (Object.keys(HASH_OF_VIEW) as SettingsView[]).find(
    (candidate) => HASH_OF_VIEW[candidate] === hash,
  );
  return view === undefined
    ? { view: "account", normalize: true }
    : { view, normalize: false };
}

// 項目の画面か(分類でないか)。
export function isSettingsItemView(
  view: SettingsView,
): view is SettingsItemView {
  return view === "user-name" || view === "email" || view === "delete-account";
}

// 表示のハッシュ。
export function settingsHashOf(view: SettingsView): string {
  return HASH_OF_VIEW[view];
}

// パネルが積む履歴の項目の状態。depth: 起点からの段数(1以上)。
type SettingsHistoryState = {
  settingsDepth: number;
};

// 履歴の項目の起点からの段数。パネルが積んでいない項目(アドレス欄や読み込みで開いた項目)は0。
// state: 今の`history.state`。
export function settingsDepthOf(state: unknown): number {
  if (typeof state !== "object" || state === null) return 0;
  const { settingsDepth } = state as Partial<
    Record<keyof SettingsHistoryState, unknown>
  >;
  return typeof settingsDepth === "number" ? settingsDepth : 0;
}

// 積む項目の状態。自分の値だけを持つ新しいオブジェクトを返す(Next.jsの内部の印を持つ今の状態を渡すと、Next.jsが取り込まないため)。
export function settingsHistoryStateOf(depth: number): SettingsHistoryState {
  return { settingsDepth: depth };
}
