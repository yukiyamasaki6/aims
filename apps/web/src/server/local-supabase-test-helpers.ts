// ローカルのSupabaseに利用者として当てるDB接続の検査(`*.db.test.ts`)の共通の組み立て。
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/database-types";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

function localEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see vitest.db.config.mts)`);
  return value;
}

// ローカルのAPIだけに当てる。手元でないホストは、本番へ向けた書き込みを避けるため拒む。
function localUrl(): string {
  const url = localEnv("NEXT_PUBLIC_SUPABASE_URL");
  if (!LOCAL_HOSTS.has(new URL(url).hostname)) {
    throw new Error("The DB checks run only against the local Supabase.");
  }
  return url;
}

// 確認済みの利用者を作り、その利用者のセッションを持つ接続を返す。メールを経ずに、管理のAPIが発行した確認の印で認証する。
export async function signedInClient(): Promise<{
  client: SupabaseClient<Database>;
  userId: string;
}> {
  const url = localUrl();
  const options = { auth: { autoRefreshToken: false, persistSession: false } };
  const admin = createClient(url, localEnv("SUPABASE_SECRET_KEY"), options);
  const email = `db-contract-${randomUUID()}@example.com`;
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (created.error) throw created.error;
  const link = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (link.error) throw link.error;
  const client = createClient<Database>(
    url,
    localEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
    options,
  );
  const verified = await client.auth.verifyOtp({
    token_hash: link.data.properties.hashed_token,
    type: "magiclink",
  });
  if (verified.error || !verified.data.user) {
    throw verified.error ?? new Error("no user");
  }
  return { client, userId: verified.data.user.id };
}
