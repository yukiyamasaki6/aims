import { createClient } from "@supabase/supabase-js";
import { testUserSession } from "./auth";

// 同じテストで準備した利用者のセッションのアクセストークンで、管理APIから全セッションを無効にする(サーバー側で更新トークンが拒否される状態にする)。
export async function revokeAllSessions(input: { email: string }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !anonKey || !secretKey) {
    throw new Error("Missing Supabase environment variables in e2e test.");
  }
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const user = createClient(url, anonKey, options);
  const stored = testUserSession(input.email);
  if (!stored) throw new Error(`No stored session for ${input.email}.`);
  const { data, error } = await user.auth.setSession(stored);
  if (error || !data.session) throw error ?? new Error("no session");
  const admin = createClient(url, secretKey, options);
  const result = await admin.auth.admin.signOut(
    data.session.access_token,
    "global",
  );
  if (result.error) throw result.error;
}
