import {
  createClient as createSupabaseClient,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { Database } from "@/database-types";

let client: SupabaseClient<Database> | undefined;

// ブラウザのSupabaseの接続。同じ画面では同じ接続を返す。環境変数が無いときは、SDKが投げる。
// セッションは、SDKの既定のとおりブラウザの保存領域(localStorage)に置く。サーバーはセッションを読まないため、Cookieには置かない。
export function createClient(): SupabaseClient<Database> {
  client ??= createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    {
      auth: {
        // Googleでの認証は、認可コードの横取りを防ぐ方式(PKCE)で行う。SDKの既定は別の方式(implicit)のため、明示する。
        flowType: "pkce",
        // URLの`code`は自動で交換しない。Googleでの認証の戻りは、戻り先の画面が明示して1回だけ交換する(自動の交換は、最初に接続を使った画面が、別の検証子の`code`を先に消費しうるため)。
        detectSessionInUrl: false,
      },
    },
  );
  return client;
}
