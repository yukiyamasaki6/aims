// 約束の正本：画面の経路の表。経路の定数とURLを作る関数、経路の表と、表から導く枠の一覧・URLの書き換え・枠の判定を持つ。
// next.config.tsとserwist.config.mjsが直接読み込むため、値のimportを持たず、型注釈以外の構文(enum等)は使わない。
// `export const …`と、型注釈つきの`export function …`、`as const`・`satisfies`・`type`だけで書く(Nodeの型除去で読める形)。
// サインインの確認の範囲と戻り先として許す範囲は、表から導かず、auth-routes.tsが持つ(表の行との照合はテストが行う)。

// 認証の画面の経路。
export const SIGN_IN_PATH = "/signin";

// アプリの紹介画面。ロゴの行き先。
export const HOME_PATH = "/";

// 利用規約とプライバシーポリシーの現行版の画面。
export const TERMS_PATH = "/terms";
export const PRIVACY_PATH = "/privacy";

// 利用規約とプライバシーポリシーの各版の画面。版は施行日(`YYYY-MM-DD`)。
export function termsVersionPath(version: string): string {
  return `${TERMS_PATH}/${version}`;
}

export function privacyVersionPath(version: string): string {
  return `${PRIVACY_PATH}/${version}`;
}

// ラウンドのホーム、履歴、ラウンドの開始画面、詳細の画面の経路。
// ROUNDS_PATHはホーム画面で、ラウンドの画面全体の根(保護の範囲)でもある。
export const ROUNDS_PATH = "/rounds";
export const ROUNDS_HISTORY_PATH = `${ROUNDS_PATH}/history` as const;
export const NEW_ROUND_PATH = `${ROUNDS_PATH}/new` as const;
export const ROUNDS_JOIN_PATH = `${ROUNDS_PATH}/join` as const;

// 履歴の戻りの印。履歴の検索部にこの組があるURLで開いたときは「戻った」、無いときは「開いた」。
export const ROUNDS_HISTORY_RETURN_PARAM = "return";
export const ROUNDS_HISTORY_RETURN_VALUE = "1";
export const ROUNDS_HISTORY_RETURN_PATH = `${ROUNDS_HISTORY_PATH}?${ROUNDS_HISTORY_RETURN_PARAM}=${ROUNDS_HISTORY_RETURN_VALUE}`;

// 詳細の遷移元。URLのクエリに載せ、履歴から開いたときだけ付ける(無ければホーム)。
export const ROUND_ORIGIN_PARAM = "from";
export const ROUND_ORIGIN_HISTORY = "history";

// 参加の直後の印。詳細が1度だけ読み、射手の番号が無ければ射手の登録を開く。
export const ROUND_ASSIGN_PARAM = "assign";
export const ROUND_ASSIGN_VALUE = "1";

// 詳細の経路。履歴から開くとき(from = "history")は遷移元のクエリを、参加の直後(joined)は参加の印を付ける。
export function roundPath(
  roundId: string,
  from?: string,
  joined?: boolean,
): string {
  const path = `${ROUNDS_PATH}/${roundId}`;
  if (joined) return `${path}?${ROUND_ASSIGN_PARAM}=${ROUND_ASSIGN_VALUE}`;
  return from === ROUND_ORIGIN_HISTORY
    ? `${path}?${ROUND_ORIGIN_PARAM}=${ROUND_ORIGIN_HISTORY}`
    : path;
}

// IDを含む画面は、全てのIDで同じ静的な枠(プレースホルダーのIDで描く)で配る。
export const FRAME_ID = "_";
export const ROUND_FRAME_PATH = `${ROUNDS_PATH}/${FRAME_ID}` as const;

// チームの一覧、参加、チームの画面の経路。
export const TEAMS_PATH = "/teams";
export const TEAMS_JOIN_PATH = `${TEAMS_PATH}/join` as const;

export function teamPath(teamId: string): string {
  return `${TEAMS_PATH}/${teamId}`;
}

export const TEAM_FRAME_PATH = `${TEAMS_PATH}/${FRAME_ID}` as const;

// 招待の参加の画面の、招待コードのクエリ(認証の戻りの`code`と区別する名前)。
export const INVITE_PARAM = "invite";

export function roundInvitePath(code: string): string {
  return `${ROUNDS_JOIN_PATH}?${INVITE_PARAM}=${encodeURIComponent(code)}`;
}

export function teamInvitePath(code: string): string {
  return `${TEAMS_JOIN_PATH}?${INVITE_PARAM}=${encodeURIComponent(code)}`;
}

// 設定パネルの表示を表すURLのハッシュ。設定はパスを持たず、サインイン後の画面の上に重ねる。
// SETTINGS_HASHは設定全体の接頭で、それ自体は分類「アカウント」として開く。
export const SETTINGS_HASH = "#settings";
export const SETTINGS_ACCOUNT_HASH = `${SETTINGS_HASH}/account`;
export const SETTINGS_NOTICES_HASH = `${SETTINGS_HASH}/notices`;
export const SETTINGS_LEGAL_HASH = `${SETTINGS_HASH}/legal`;
export const SETTINGS_CONTACT_HASH = `${SETTINGS_HASH}/contact`;
export const CHANGE_EMAIL_HASH = `${SETTINGS_ACCOUNT_HASH}/email`;
export const CHANGE_USER_NAME_HASH = `${SETTINGS_ACCOUNT_HASH}/user-name`;
export const DELETE_ACCOUNT_HASH = `${SETTINGS_ACCOUNT_HASH}/delete-account`;

// チーム設定の表示を表すURLのハッシュ。チームの詳細の上に重ねる。対象はパスのチームで、ハッシュはチームのIDを持たない。
// TEAM_SETTINGS_HASHはチーム設定全体の接頭で、それ自体は分類「メンバー」として開く。
export const TEAM_SETTINGS_HASH = "#team-settings";
export const TEAM_SETTINGS_MEMBERS_HASH = `${TEAM_SETTINGS_HASH}/members`;
export const TEAM_SETTINGS_GENERAL_HASH = `${TEAM_SETTINGS_HASH}/general`;
export const TEAM_SETTINGS_NAME_HASH = `${TEAM_SETTINGS_GENERAL_HASH}/name`;

// Googleアカウントの追加の戻り先のクエリ。戻りが追加のものだと見分けるための固定の値の組(`?link-google=1`)。
export const LINK_GOOGLE_PARAM = "link-google";
export const LINK_GOOGLE_VALUE = "1";

// Service Workerのスクリプトの配信先。
export const SW_PATH = "/sw.js";

// 経路の表の1行。patternはURLの型(`:名前`は空でない1区切りに当たる)、frameは端末へ保存してService Workerが返す枠の経路(枠を持たない画面はnull)。
// サインイン画面も枠を持つ。画面を見せてよい利用者は経路の規則(auth-routes.ts)が決め、入口が描く前に端末の識別情報で判定するため、オフラインでも開け、サインイン済みなら記録の画面へ進める。
type ScreenRoute = { pattern: string; frame: string | null };

// 経路の表。枠の判定は、上から順に当てる(静的な経路を、同じ深さの`:id`より先に置く)。
// 行を足すときは、app/にページのファイルを置き、保護の範囲(auth-routes.ts)に入るか、公開の画面として照合のテストに見せてよい利用者を挙げる。
export const SCREEN_ROUTES = [
  { pattern: HOME_PATH, frame: null },
  { pattern: SIGN_IN_PATH, frame: SIGN_IN_PATH },
  { pattern: TERMS_PATH, frame: null },
  { pattern: `${TERMS_PATH}/:version`, frame: null },
  { pattern: PRIVACY_PATH, frame: null },
  { pattern: `${PRIVACY_PATH}/:version`, frame: null },
  { pattern: ROUNDS_PATH, frame: ROUNDS_PATH },
  { pattern: ROUNDS_HISTORY_PATH, frame: ROUNDS_HISTORY_PATH },
  { pattern: NEW_ROUND_PATH, frame: NEW_ROUND_PATH },
  { pattern: ROUNDS_JOIN_PATH, frame: ROUNDS_JOIN_PATH },
  { pattern: `${ROUNDS_PATH}/:id`, frame: ROUND_FRAME_PATH },
  { pattern: TEAMS_PATH, frame: TEAMS_PATH },
  { pattern: TEAMS_JOIN_PATH, frame: TEAMS_JOIN_PATH },
  { pattern: `${TEAMS_PATH}/:id`, frame: TEAM_FRAME_PATH },
] as const satisfies readonly ScreenRoute[];

// 枠の経路の型。
export type FramePath = Exclude<(typeof SCREEN_ROUTES)[number]["frame"], null>;

// 全ての画面の枠の経路(表の順)。
export const FRAME_PATHS: FramePath[] = SCREEN_ROUTES.flatMap((route) =>
  route.frame === null ? [] : [route.frame],
);

// 配信のサーバーの書き換え。URLの型が枠と違う行(IDを含む画面)を、その枠へ向ける。
export const FRAME_REWRITES: { source: string; destination: string }[] =
  SCREEN_ROUTES.flatMap((route) =>
    route.frame === null || route.pattern === route.frame
      ? []
      : [{ source: route.pattern, destination: route.frame }],
  );

function matches(pattern: string, pathname: string): boolean {
  const expected = pattern.split("/");
  const actual = pathname.split("/");
  return (
    expected.length === actual.length &&
    expected.every((part, index) =>
      part.startsWith(":") ? actual[index] !== "" : part === actual[index],
    )
  );
}

// 経路に対応する枠の経路。枠のない経路(表に無い経路、枠を持たない画面)はnull。
// 末尾スラッシュ付きや、IDを含む画面の下の経路は一致させない。
export function framePathOf(pathname: string): FramePath | null {
  return (
    SCREEN_ROUTES.find((route) => matches(route.pattern, pathname))?.frame ??
    null
  );
}
