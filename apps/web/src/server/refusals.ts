// 約束：データベースの拒否のうち、2つ以上の能力が見分けるもの。拒否は、コードと文言(`raise exception`の本文)の組で見分ける(docs/security.mdの「DBの拒否」)。
// 1つの能力だけが見分ける拒否は、その能力が持つ。
import type { DbResponse } from "./database";

export type DbRefusal = { code: string; raised: string };

// 管理者が1人以上いることの検査(不変条件のトリガー)。チームの操作と、退会が見分ける。
export const TEAM_ADMIN_REQUIRED: DbRefusal = {
  code: "23514",
  raised: "team_admin_required",
};

export function isRefusal(
  response: Pick<DbResponse, "error">,
  refusal: DbRefusal,
): boolean {
  return (
    response.error?.code === refusal.code &&
    response.error.message === refusal.raised
  );
}
