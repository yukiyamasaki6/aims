import type { DatabaseGateway } from "@/lib/supabase/contract/database";
import type { EmailIdentityPreparation } from "../application/link-google";

// DB関数の部分。引数の無い関数で、生成した型は`Args: Record<PropertyKey, never>`のため、呼び出しの型は空の引数の形で書く。
export type EmailIdentityDbSchema = {
  Functions: { ensure_email_identity: { Args: object; Returns: undefined } };
  Tables: Record<never, never>;
};

// DBの関数`ensure_email_identity()`を呼ぶ。メールの手段が無ければ作る(冪等)。成功の応答のときだけ真を返す。
export function createSupabaseEmailIdentity(
  database: DatabaseGateway<EmailIdentityDbSchema>,
): EmailIdentityPreparation {
  return {
    ensure: async () => {
      try {
        const { error } = await database.rpc("ensure_email_identity", {});
        return !error;
      } catch {
        return false;
      }
    },
  };
}
