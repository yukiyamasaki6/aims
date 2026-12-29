// 詳細の遷移元。開いた画面のパスがURLのクエリに載り、再読み込み、サインインし直し、別のタブでも変わらない。経路の値は経路表(`@/routes`)が持つ。
import { destinationOf } from "@/auth-routes";
import { framePathOf, ROUND_ORIGIN_PARAM, ROUNDS_PATH } from "@/routes";

// URLの検索部から戻り先のパスを読む。`from`が、サインインが要る範囲の、経路の表にある画面のパスならそれで、無い・不正な値はホーム。
// 経路の表に無いパスへアプリの中で移ると、描く画面が無い。
export function originPathOf(search: string): string {
  const path = destinationOf(
    new URLSearchParams(search).get(ROUND_ORIGIN_PARAM),
  );
  const [pathname = ""] = path.split(/[?#]/);
  return framePathOf(pathname) === null ? ROUNDS_PATH : path;
}
