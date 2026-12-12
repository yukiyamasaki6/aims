// 所有者とコードの操作結果、失敗の分類、番号変更の応答までの所有者の予測。
import type { FetchResult } from "@/action";
import type { InviteCode } from "@/invitation";
import type { RoundOwner } from "../rules";
import type { CodeWrite } from "./member-queries";

// 効かなかった(applied: false)理由。MISSING: ラウンドが無い(作成が未送信を含む)、DISABLED: ラウンドが削除済み、NOT_OWNER: 対象が所有者でない、FORBIDDEN: 権限が無い(拒否)、UNSENT_RECORDS: このタブにラウンドの未送信の記録があるため、外れる操作を送らなかった。
export type MemberRejection =
  | "MISSING"
  | "DISABLED"
  | "NOT_OWNER"
  | "FORBIDDEN"
  | "UNSENT_RECORDS";

// newRoundIdは、記録を複製して外れたときの新しいラウンド。
export type MemberWrite =
  | { applied: true; newRoundId?: string }
  | { applied: false; reason: MemberRejection };

export type MemberOperation = "setNumber" | "leave";

// 操作の結果。操作の後のラウンドの取り直しは、待たずに裏で行い、結果に含めない(失敗しても操作の成否に影響しない)。
export type MemberOutcome = {
  write: FetchResult<MemberWrite>;
};

// 操作が成功でなかったときに利用者へ示す内容の種類。通信できない、操作ごとの失敗、ラウンドが未送信、未送信の記録があって外れられない、の4つである。
export type MemberFailure =
  | "offline"
  | `${MemberOperation}Failed`
  | "unsent"
  | "unsentRecords";

// 操作の結果から、利用者へ示す内容を決める。呼び出し、効かなかった理由の順に優先し、示すものが無ければnull。
// 効かなかった理由のうち、DISABLEDと、番号の変更と外れるのFORBIDDEN(呼び出し元が所有者でない)は、裏の取り直しで画面が切り替わるため示さない。
export function memberFailureOf(
  operation: MemberOperation,
  { write }: MemberOutcome,
): MemberFailure | null {
  const failed = `${operation}Failed` as const;
  if (write.status === "offline") return "offline";
  if (write.status !== "ok") return failed;
  if (write.data.applied) return null;
  const { reason } = write.data;
  if (reason === "MISSING") return "unsent";
  if (reason === "UNSENT_RECORDS") return "unsentRecords";
  if (reason === "DISABLED") return null;
  if (reason === "FORBIDDEN") return null;
  return failed;
}

// `userId`の番号を`shooterNumber`にした後の所有者。同じ番号を持つほかの所有者は、番号を持たなくなる(サーバーの`set_round_owner_number`と同じ規則)。
// 応答から取り直しが届くまでの表示に使う予測で、食い違っても取り直しで直る。
export function ownersWithNumber(
  owners: readonly RoundOwner[],
  userId: string,
  shooterNumber: number | null,
): RoundOwner[] {
  return owners.map((owner) => {
    if (owner.user_id === userId) {
      return { ...owner, shooter_number: shooterNumber };
    }
    return shooterNumber !== null && owner.shooter_number === shooterNumber
      ? { ...owner, shooter_number: null }
      : owner;
  });
}

export type CodeOutcome = {
  write: FetchResult<CodeWrite>;
  // 操作の後に表示するコード(応答から決める)。コードを変えないときはnull。
  code: { status: "ok"; data: InviteCode | null } | null;
};

// コードの操作の失敗。通信できない、失敗(発行の拒否を含む)の2つである。
// 権限のない無効化は、コードが無い状態を示すので失敗にしない。
export type CodeFailure = "offline" | "failed";
export function codeFailureOf({ write }: CodeOutcome): CodeFailure | null {
  if (write.status === "offline") return "offline";
  return write.status === "ok" ? null : "failed";
}
