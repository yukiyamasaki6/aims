import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { DetailResult } from "./fetch-status";
import {
  allMembersOf,
  type HistoryPeople,
  type HistoryTeam,
} from "./history-people";
import type { RoundOwner } from "./scorecard-types";

// 所有者を加える・追加を取り消す・射手の番号を変える・ラウンドから抜けるの結果。効かなかった(applied: false)理由は、MISSING: ラウンドが無い(作成が未送信を含む)、DISABLED: ラウンドが削除済み、NOT_OWNER: 対象が所有者でない、FORBIDDEN: 権限が無い(拒否)、NOT_ADDER: 対象の所有者を呼び出し元が追加していない、EXPIRED: 追加から取り消せる時間を過ぎた、UNSENT_RECORDS: 端末にラウンドの送信待ちの記録があるため抜けない(呼び出さない)。
export type RoundMemberRejection =
  | "MISSING"
  | "DISABLED"
  | "NOT_OWNER"
  | "FORBIDDEN"
  | "UNSENT_RECORDS"
  | "NOT_ADDER"
  | "EXPIRED";
export type RoundMemberWrite =
  | { applied: true }
  | { applied: false; reason: RoundMemberRejection };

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
// `teamId`のundefinedは選んでいない状態で、所属するチームが1つならそのチーム、他は指定なしにする。選んだチームが無ければ指定なしで、所属する全チームのメンバーを並べる。
export function shareListOf(
  people: HistoryPeople,
  teamId: string | null | undefined,
): { teamId: string | null; members: HistoryTeam["members"] } {
  const { teams } = people;
  const onlyTeamId = teams.length === 1 ? teams[0].id : null;
  const chosen = teamId === undefined ? onlyTeamId : teamId;
  const team = teams.find((candidate) => candidate.id === chosen);
  return team
    ? { teamId: team.id, members: team.members }
    : { teamId: null, members: allMembersOf(people) };
}

// 所有者のダイアログが取得する内容。ラウンド共有の一覧の元になるチームと、呼び出し元が今、追加を取り消せる所有者。
export type RoundMembersSource = {
  people: HistoryPeople;
  cancellableIds: string[];
};

export type RoundMemberOperation =
  | "addOwner"
  | "cancelAddition"
  | "setNumber"
  | "leave";

// 操作の呼び出しの結果と、その後のラウンドの取り直しの結果(取り直していなければnull)。`cancellableIds`は、所有者を加える・追加を取り消すの後に取り直せた、追加を取り消せる所有者である。
export type RoundMemberOutcome = {
  write: FetchResult<RoundMemberWrite>;
  refresh: DetailResult<null> | null;
  cancellableIds?: string[];
};

// 操作が成功でなかったときに利用者へ示す内容の種類。オフライン、操作ごとの失敗、ラウンドが未送信、未送信の記録があって抜けられない、の4つである。
export type RoundMemberFailure =
  | "offline"
  | `${RoundMemberOperation}Failed`
  | "unsent"
  | "unsentRecords";

// 操作の後のラウンドの取り直しに失敗したか。「見つからない」は失敗にしない。
export function isRefreshFailed({ refresh }: RoundMemberOutcome): boolean {
  return refresh?.status === "offline" || refresh?.status === "error";
}

// 操作の結果から、利用者へ示す内容を決める。呼び出し、取り直し、効かなかった理由の順に優先し、示すものが無ければnull。
// 取り直しの失敗を示すのは抜けるだけである。ほかの操作では、所有者のダイアログが一覧を取得の失敗の表示に切り替える。
// 効かなかった理由のうち、DISABLEDと、番号の変更と抜けるのFORBIDDEN(呼び出し元が所有者でない)は、取り直しで画面が切り替わるため示さない。
export function roundMemberFailureOf(
  operation: RoundMemberOperation,
  { write, refresh }: RoundMemberOutcome,
): RoundMemberFailure | null {
  const failed = `${operation}Failed` as const;
  if (write.status === "offline") return "offline";
  if (write.status !== "ok") return failed;
  if (operation === "leave" && refresh?.status === "offline") return "offline";
  if (operation === "leave" && refresh?.status === "error") return failed;
  if (write.data.applied) return null;
  const { reason } = write.data;
  if (reason === "MISSING") return "unsent";
  if (reason === "UNSENT_RECORDS") return "unsentRecords";
  if (reason === "DISABLED") return null;
  if (reason === "FORBIDDEN" && operation !== "addOwner") return null;
  return failed;
}
