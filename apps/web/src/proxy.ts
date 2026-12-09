import type { NextRequest } from "next/server";
import { redirectFor } from "@/features/auth/domain/auth-routes";
import { updateSession } from "@/lib/supabase/infrastructure/session";

export async function proxy(request: NextRequest) {
  const { signedIn, respond } = await updateSession(request);
  const destination = redirectFor({
    signedIn,
    pathname: request.nextUrl.pathname,
    search: request.nextUrl.search,
  });
  return respond(
    destination === null ? null : new URL(destination, request.url),
  );
}

// matcherはNext.jsがビルド時に静的に読み、定数を参照できない(変数は無視される)ため、経路の持ち主(経路表のSIGN_IN_PATH)を文字列で再掲する。proxy.test.tsが経路の規則との一致を確かめる。
// サインイン後の画面は対象にしない。それらの画面は静的な枠で、Service Workerがそのままのパスでプリキャッシュする。未認証の利用者は、画面の中のサインインの監視がサインイン画面へ移す。
export const config = {
  matcher: ["/signin"],
};
