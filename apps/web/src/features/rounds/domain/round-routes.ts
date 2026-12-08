// ラウンドの画面の経路を判定・変換する関数。経路の持ち主は経路表(src/routes.ts)である。
// 例外: 要求の入口の対象の指定(proxy.tsのmatcher)は、Next.jsが静的に読み、定数を参照できないため文字列で再掲する。
import {
  ROUND_ORIGIN_HISTORY,
  ROUND_ORIGIN_PARAM,
  ROUNDS_HISTORY_RETURN_PARAM,
  ROUNDS_HISTORY_RETURN_PATH,
  ROUNDS_HISTORY_RETURN_VALUE,
  ROUNDS_PATH,
} from "@/routes";

const ROUND_PATH = new RegExp(
  `^${ROUNDS_PATH}/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`,
  "i",
);

// 経路からラウンドのIDを読む。UUIDでなければnull。
// 非UUIDをそのまま問い合わせると22P02(400)になり「見つかりません」と区別できないため、UUID形式かをここで検証する。
export function roundIdOfPath(pathname: string): string | null {
  return ROUND_PATH.exec(pathname)?.[1] ?? null;
}

// 詳細の遷移元。履歴から開いたときだけ"history"で、それ以外はホーム。
export type RoundOrigin = "home" | "history";

// URLの検索部から遷移元を読む。`from`が`history`と完全に一致するときだけ履歴、無い・未知の値・重複などは全てホーム。
export function roundOriginOf(search: string): RoundOrigin {
  const values = new URLSearchParams(search).getAll(ROUND_ORIGIN_PARAM);
  return values.length === 1 && values[0] === ROUND_ORIGIN_HISTORY
    ? "history"
    : "home";
}

// 遷移元に対応する戻り先の経路。経路表の定数からだけ作る。履歴の戻り先は戻りの印のあるURLで、離れる前の表示に戻る。
export function originPathOf(origin: RoundOrigin): string {
  return origin === "history" ? ROUNDS_HISTORY_RETURN_PATH : ROUNDS_PATH;
}

// 履歴のURLの検索部に戻りの印があるか。印があれば「戻った」、無ければ「開いた」。
export function isHistoryReturn(search: string): boolean {
  return (
    new URLSearchParams(search).get(ROUNDS_HISTORY_RETURN_PARAM) ===
    ROUNDS_HISTORY_RETURN_VALUE
  );
}
