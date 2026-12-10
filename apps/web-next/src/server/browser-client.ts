import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/database-types";

// ブラウザのSupabaseの接続。同じ画面では同じ接続を返す(ライブラリが1つにする)。環境変数が無いときは、@supabase/ssrが投げる。
export function createClient() {
  // URLの`code`は自動で交換しない。Googleでの認証の戻りは、戻り先の画面が明示して1回だけ交換する(自動の交換は、最初に接続を使った画面が、別の検証子の`code`を先に消費しうるため)。
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { auth: { detectSessionInUrl: false } },
  );
}
