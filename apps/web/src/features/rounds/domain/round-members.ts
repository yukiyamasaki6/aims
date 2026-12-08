import type { DetailResult, FetchResult } from "./fetch-status";
import {
  allMembersOf,
  type HistoryPeople,
  type HistoryTeam,
} from "./history-people";
import type { RoundOwner } from "./scorecard-types";

// 所有者を加える・追加を取り消す・射手の番号を変える・ラウンドから抜けるの結果。効かなかった(applied: false)理由は、MISSING: ラウンドが無い(作成が未送信を含む)、DISABLED: ラウンドが削除済み、NOT_OWNER: 対象が所有者でない、FORBIDDEN: 権限が無い(拒否)、SOLE_OWNER: ほかに所有者がいないため抜けられない(拒否)、NOT_ADDER: 対象の所有者を呼び出し元が追加していない、EXPIRED: 追加から取り消せる時間を過ぎた、UNSENT_RECORDS: 端末にラウンドの送信待ちの記録があるため抜けない(呼び出さない)。
export type RoundMemberRejection =
  | "MISSING"
  | "DISABLED"
  | "NOT_OWNER"
  | "FORBIDDEN"
  | "SOLE_OWNER"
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

// 操作が成功でなかったときに利用者へ示す内容の種類。失敗(`...Failed`)は届かなかった・失敗した場合で、それ以外は効かなかった理由と拒否である。
export type RoundMemberFailure =
  | "offline"
  | "addOwnerFailed"
  | "cancelAdditionFailed"
  | "setNumberFailed"
  | "leaveFailed"
  | "refreshFailed"
  | "unsent"
  | "notOwner"
  | "addOwnerForbidden"
  | "soleOwner"
  | "unsentRecords"
  | "cancelNotOwner"
  | "cancelNotAdder"
  | "cancelExpired";

// 効かなかった理由ごとに示す内容。示さない理由は載せない。
// MISSINGは作成が未送信の場合で、削除の場合は取り直しで画面がラウンドの見つからない表示に変わる。DISABLEDと、番号の変更と抜けるのFORBIDDEN(呼び出し元が所有者でない)も、画面が切り替わる。
const REJECTION_FAILURES: Record<
  RoundMemberOperation,
  Partial<Record<RoundMemberRejection, RoundMemberFailure>>
> = {
  addOwner: { MISSING: "unsent", FORBIDDEN: "addOwnerForbidden" },
  cancelAddition: {
    MISSING: "unsent",
    NOT_OWNER: "cancelNotOwner",
    NOT_ADDER: "cancelNotAdder",
    EXPIRED: "cancelExpired",
  },
  setNumber: { MISSING: "unsent", NOT_OWNER: "notOwner" },
  leave: {
    MISSING: "unsent",
    SOLE_OWNER: "soleOwner",
    UNSENT_RECORDS: "unsentRecords",
  },
};

// 操作の結果から、利用者へ示す内容を決める。呼び出し、取り直し、効かなかった理由の順に優先し、示すものが無ければnull。
// 取り直しの「見つからない」は失敗にしない。
export function roundMemberFailureOf(
  operation: RoundMemberOperation,
  { write, refresh }: RoundMemberOutcome,
): RoundMemberFailure | null {
  if (write.status === "offline") return "offline";
  if (write.status !== "ok") return `${operation}Failed`;
  if (refresh?.status === "offline") return "offline";
  if (refresh?.status === "error") return "refreshFailed";
  if (write.data.applied) return null;
  return REJECTION_FAILURES[operation][write.data.reason] ?? null;
}

// 追加を取り消せない理由。失敗でなく、確認の無いほかの内容と違い、所有者のダイアログの下部に示す。
const CANCEL_REFUSALS: readonly RoundMemberFailure[] = [
  "cancelNotOwner",
  "cancelNotAdder",
  "cancelExpired",
];

export function isCancelRefusal(kind: RoundMemberFailure): boolean {
  return CANCEL_REFUSALS.includes(kind);
}
