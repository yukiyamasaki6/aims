// 所有者の操作の結果の値と、利用者へ示す失敗の分類、ラウンド共有の一覧の求め方、番号の変更の応答までの所有者の予測。
import type { FetchResult } from "@/action";
import { allMembersOf, type People, type PeopleTeam } from "@/teams";
import type { RefreshResult } from "../ledger";
import type { RoundOwner } from "../rules";

// 効かなかった(applied: false)理由。MISSING: ラウンドが無い(作成が未送信を含む)、DISABLED: ラウンドが削除済み、NOT_OWNER: 対象が所有者でない、FORBIDDEN: 権限が無い(拒否)、NOT_ADDER: 対象の所有者を呼び出し元が追加していない、EXPIRED: 追加から取り消せる時間を過ぎた、UNSENT_RECORDS: このタブにラウンドの未送信の記録があるため、外れる操作を送らなかった。
export type MemberRejection =
  | "MISSING"
  | "DISABLED"
  | "NOT_OWNER"
  | "FORBIDDEN"
  | "UNSENT_RECORDS"
  | "NOT_ADDER"
  | "EXPIRED";

export type MemberWrite =
  | { applied: true }
  | { applied: false; reason: MemberRejection };

export type MemberOperation =
  | "addOwner"
  | "cancelAddition"
  | "setNumber"
  | "leave";

// 操作の結果と、その後のラウンドの取り直しの結果(取り直していなければnull)。`cancellableIds`は、所有者を加える・追加を取り消すの後に取り直せた、追加を取り消せる所有者である。
export type MemberOutcome = {
  write: FetchResult<MemberWrite>;
  refresh: RefreshResult | null;
  cancellableIds?: string[];
};

// 操作が成功でなかったときに利用者へ示す内容の種類。通信できない、操作ごとの失敗、ラウンドが未送信、未送信の記録があって外れられない、の4つである。
export type MemberFailure =
  | "offline"
  | `${MemberOperation}Failed`
  | "unsent"
  | "unsentRecords";

// 操作の後のラウンドの取り直しに失敗したか。「見つからない」と「延期」は失敗にしない(画面が切り替わるか、まだサーバーに無い)。
export function isRefreshFailed({ refresh }: MemberOutcome): boolean {
  return refresh === "offline" || refresh === "error";
}

// 操作の結果から、利用者へ示す内容を決める。呼び出し、取り直し、効かなかった理由の順に優先し、示すものが無ければnull。
// 取り直しの失敗を示すのは外れる操作だけである。ほかの操作では、所有者のダイアログが一覧を取得の失敗の表示に切り替える。
// 効かなかった理由のうち、DISABLEDと、番号の変更と外れるのFORBIDDEN(呼び出し元が所有者でない)は、取り直しで画面が切り替わるため示さない。
export function memberFailureOf(
  operation: MemberOperation,
  { write, refresh }: MemberOutcome,
): MemberFailure | null {
  const failed = `${operation}Failed` as const;
  if (write.status === "offline") return "offline";
  if (write.status !== "ok") return failed;
  if (operation === "leave" && refresh === "offline") return "offline";
  if (operation === "leave" && refresh === "error") return failed;
  if (write.data.applied) return null;
  const { reason } = write.data;
  if (reason === "MISSING") return "unsent";
  if (reason === "UNSENT_RECORDS") return "unsentRecords";
  if (reason === "DISABLED") return null;
  if (reason === "FORBIDDEN" && operation !== "addOwner") return null;
  return failed;
}

// ラウンド共有の一覧の1人の状態。shared: 共有していて取り消せない、cancellable: 共有を取り消せる、open: まだ共有していない。
export type ShareState = "shared" | "cancellable" | "open";

export function shareStateOf(
  userId: string,
  owners: readonly RoundOwner[],
  cancellableIds: readonly string[],
): ShareState {
  if (!owners.some((owner) => owner.user_id === userId)) return "open";
  return cancellableIds.includes(userId) ? "cancellable" : "shared";
}

// ラウンド共有の、選んでいるチーム(nullは指定なし)と並べる人。
// `teamId`のundefinedは選んでいない状態で、所属するチームが1つならそのチーム、ほかは指定なしにする。選んだチームが所属に無ければ指定なしで、所属する全チームのメンバーを並べる。
export function shareListOf(
  people: People,
  teamId: string | null | undefined,
): { teamId: string | null; members: PeopleTeam["members"] } {
  const { teams } = people;
  const onlyTeamId = teams.length === 1 ? teams[0].id : null;
  const chosen = teamId === undefined ? onlyTeamId : teamId;
  const team = teams.find((candidate) => candidate.id === chosen);
  return team
    ? { teamId: team.id, members: team.members }
    : { teamId: null, members: allMembersOf(people) };
}

// `userId`の番号を`shooterNumber`にした後の所有者。同じ番号を持つほかの所有者は、番号を持たなくなる(サーバーの`set_round_owner_number`と同じ規則)。
// 応答までの表示に使う予測で、食い違っても操作の後の取り直しで直る。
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
