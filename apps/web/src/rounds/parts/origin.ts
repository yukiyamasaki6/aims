// 詳細の遷移元。履歴から開いたときだけURLのクエリに載り、再読み込み、サインインし直し、別のタブでも変わらない(R-D3)。経路の値は経路表(`@/routes`)が持つ。
import {
  ROUND_ORIGIN_HISTORY,
  ROUND_ORIGIN_PARAM,
  ROUNDS_HISTORY_RETURN_PATH,
  ROUNDS_PATH,
} from "@/routes";

// 詳細の遷移元。履歴から開いたときだけ"history"で、それ以外はホーム。
export type RoundOrigin = "home" | "history";

// URLの検索部から遷移元を読む。`from`が`history`と完全に一致するときだけ履歴で、無い・未知の値などは全てホームとして扱う。
export function roundOriginOf(search: string): RoundOrigin {
  return new URLSearchParams(search).get(ROUND_ORIGIN_PARAM) ===
    ROUND_ORIGIN_HISTORY
    ? "history"
    : "home";
}

// 遷移元に対応する戻り先の経路。履歴の戻り先は戻りの印のあるURLで、離れる前の表示に戻る。
export function originPathOf(origin: RoundOrigin): string {
  return origin === "history" ? ROUNDS_HISTORY_RETURN_PATH : ROUNDS_PATH;
}
