// 約束の正本：サインインの前後の経路の規則。サインインが要る範囲、画面を見せてよい利用者、サインインのURL、サインインの後に戻ってよい場所(遷移元)。
// 経路の文字列は、経路の表(routes.ts)が持つ。保護の範囲は、ラウンドとチームの画面の根の経路(ROUNDS_PATH、TEAMS_PATH)とその配下(前方一致)で、経路の表の行からは導かない(表に無い配下のパスの扱いを変えないため)。
// 表の全ての行の見せてよい利用者(保護の範囲か、名前で挙げた公開の画面か)は、照合のテストが確かめる。ラウンドの根は、サインインの後の既定の行き先でもある。
// 遷移元は、パスとクエリに加えてハッシュ(設定パネルの表示)を含む。ハッシュは同じ文書の中の表示だけを決め、行き先のオリジンとパスを変えないため、検証の対象にしない。
import { ROUNDS_PATH, SIGN_IN_PATH, TEAMS_PATH } from "@/routes";

export const RETURN_TO_PARAM = "returnTo";
const BASE = "http://localhost";
const PROTECTED_ROOTS = [ROUNDS_PATH, TEAMS_PATH];

// サインインが要る画面(保護の範囲の根とその配下)かを返す。
function isProtectedPath(pathname: string): boolean {
  return PROTECTED_ROOTS.some(
    (root) => pathname === root || pathname.startsWith(`${root}/`),
  );
}

// 遷移元として受け付けるのは、保護対象の同一オリジンのパスに限る。
// 検証して正規化した pathname + search + hash を返し、拒否は null。
function allowedReturnTo(raw: string | null): string | null {
  if (raw === null) return null;

  // URLパーサが//hostや/\hostの形にする迂回は、基準と別のオリジンになるため、次の検査で拒否される。
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (!isProtectedPath(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

// 画面を見せてよい利用者。signed-in: サインインが要る画面(保護の範囲)、signed-out: サインインの画面、anyone: それ以外(紹介の画面、表に無い経路)。
export type Audience = "signed-in" | "signed-out" | "anyone";

export function audienceOf(pathname: string): Audience {
  if (isProtectedPath(pathname)) return "signed-in";
  return pathname === SIGN_IN_PATH ? "signed-out" : "anyone";
}

// 画面を描く前の判定。開いた場所(パス、クエリ、ハッシュ)の画面を、この利用者に見せてはいけないとき、代わりに移る先を返す。見せてよいときはnull。
// サインインしていなければ、開いた場所を遷移元に付けたサインインへ。サインイン済みでサインインの画面を開いたら、そのURLの遷移元(無いか許されなければ既定の行き先)へ。
export function redirectOf(
  location: { pathname: string; search: string; hash: string },
  signedIn: boolean,
): string | null {
  const audience = audienceOf(location.pathname);
  if (audience === "signed-in" && !signedIn)
    return signInHref(location.pathname + location.search + location.hash);
  if (audience === "signed-out" && signedIn)
    return destinationOf(
      new URLSearchParams(location.search).get(RETURN_TO_PARAM),
    );
  return null;
}

// サインインの後の行き先。有効な遷移元があればそこ、無ければ既定の行き先(ラウンドのホーム)。
export function destinationOf(returnTo: string | null): string {
  return allowedReturnTo(returnTo) ?? ROUNDS_PATH;
}

// 遷移元を付けたサインインのURL。遷移元がnullのときは付けない。
// 入力は、ブラウザの今の場所(ハッシュを含む)か、サインイン画面のURLの遷移元である。外部の値は、読む側(destinationOf)が検証する。
export function signInHref(from: string | null): string {
  if (from === null) return SIGN_IN_PATH;
  return `${SIGN_IN_PATH}?${RETURN_TO_PARAM}=${encodeURIComponent(from)}`;
}
