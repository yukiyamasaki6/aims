// 招待コードの表示と正規化。
import { INVITE_PARAM } from "@/routes";
import type { InviteCode } from "./invite-types";

// 表示とコピーに使う招待コード。4文字ごとに「-」で区切る。
export function formatInviteCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, "$1-");
}

// 入力の正規化。「-」を除き、Crockford Base32の規則(小文字は大文字、`O`は`0`、`I`と`L`は`1`)にする。ほかの文字は変えない。
function normalizeInviteCode(input: string): string {
  return input
    .replaceAll("-", "")
    .toUpperCase()
    .replaceAll("O", "0")
    .replaceAll(/[IL]/g, "1");
}

// 参加の画面のURLのクエリにある、正規化した招待コード。無ければ空文字。
export function inviteCodeOf(params: Pick<URLSearchParams, "get">): string {
  return normalizeInviteCode(params.get(INVITE_PARAM) ?? "");
}

// 表示できる招待コード。期限が`now`以前(期限ちょうどを含む)なら無いものとする。端末に持つ値は、保存した後に期限が来うる。
export function activeInvite(
  invite: InviteCode | null,
  now: number,
): InviteCode | null {
  if (invite === null) return null;
  if (invite.expiresAt !== null && Date.parse(invite.expiresAt) <= now)
    return null;
  return invite;
}
