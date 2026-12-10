import {
  confirmedEventIds,
  hasDeletion,
  isUnknownToServer,
  type RecordBase,
  type RoundRecord,
  type StoredGroup,
} from "./record";
import { isRetainedForRefresh } from "./retention";
import { baseOfServerRound, type ServerRound } from "./server-round";

// 取得してよいかの判断と、取得の券の発行と受理。

// 1つのラウンドの取得(`refresh`)の結果。
export type RefreshResult =
  | "ok"
  | "not-found"
  | "offline"
  | "error"
  | "deferred";

// 取得を始める前の判断。
// 端末に削除の変更があれば、取得せずに見つからないとする(このタブで削除したラウンドは、送信の前でもオフラインでも見つからない)。
// 写しが無く作成が未確定なら、サーバーに問い合わせても意味が無いので、取得せずに延期する。
// それ以外は取得する。見つからないと分かった写し(null)でも取り直す(後から読めるようになるため)。
export function refreshPlan(
  record: RoundRecord | undefined,
): "fetch" | "not-found" | "deferred" {
  if (!record) return "fetch";
  if (hasDeletion(record)) return "not-found";
  if (isUnknownToServer(record)) return "deferred";
  return "fetch";
}

// 1つのラウンドの取得の券。始めたときの利用者と、そのとき既に確定していた変更の控え。
export type FetchTicket = {
  readonly userId: string | null;
  readonly covered: readonly string[];
  // 始めたときに作成が未確定だったか。取得の間に作成が確定しても、見つからないを採らないため、始めた時点で決める。
  readonly unknownToServer: boolean;
};

// 取得の結果を記録へ受け入れる内容。写しを置き換え、控えの変更を外す。
export type Acceptance = {
  readonly base: RecordBase;
  readonly covered: readonly string[];
};

// 取得の結果。`fetchedBy`は取得に使ったセッションの利用者、`currentUser`は結果が届いたときの記録の利用者。
type Receipt<T> = {
  readonly currentUser: string | null;
  readonly fetchedBy: string;
  readonly data: T;
};

// 券の利用者と、取得に使った利用者と、今の利用者が全て同じか。違えば、別の利用者の記録へ書かないため受け入れない。
function isSameUser(
  ticket: { userId: string | null },
  receipt: Receipt<unknown>,
): boolean {
  return (
    ticket.userId === receipt.currentUser &&
    receipt.fetchedBy === receipt.currentUser
  );
}

// 1つのラウンドの取得を始めるときに、券を発行する。控えは、メモリの記録の確定済みの変更から作る。
export function issueFetchTicket(
  userId: string | null,
  record: RoundRecord | undefined,
): FetchTicket {
  return {
    userId,
    covered: record ? confirmedEventIds(record.items) : [],
    unknownToServer: record ? isUnknownToServer(record) : false,
  };
}

// 1つのラウンドの取得の結果(見つからなければnull)を受け入れるか。受け入れないときはnull。
// 新旧は比べず、届いた順に受け入れる。作成が未確定だったラウンドでは、見つからないを採らない。
export function acceptFetched(
  ticket: FetchTicket,
  receipt: Receipt<ServerRound | null>,
): Acceptance | null {
  if (!isSameUser(ticket, receipt)) return null;
  const round = receipt.data;
  if (round === null) {
    return ticket.unknownToServer
      ? null
      : { base: null, covered: ticket.covered };
  }
  return {
    base: baseOfServerRound(round, receipt.fetchedBy),
    covered: ticket.covered,
  };
}

// 一括の取得の券。始めたときの利用者、対象のラウンド、ラウンドごとの控え。
export type BulkTicket = {
  readonly userId: string | null;
  readonly targets: readonly string[];
  readonly covered: ReadonlyMap<string, readonly string[]>;
};

// 一括の取得を始めるときに、券を発行する。
// 対象と確定の印は、端末の保存の組から読む。別のタブが付けた確定の印は、保存にだけあるためである。
// 控えは、保存の確定の印と、メモリの記録の確定済みの変更の和にする。確定の印の保存が終わる前に始めた取得でも、控えが欠けないためである。
export function issueBulkTicket(
  userId: string | null,
  stored: ReadonlyMap<string, StoredGroup>,
  records: ReadonlyMap<string, RoundRecord>,
): BulkTicket {
  const covered = new Map<string, string[]>();
  for (const roundId of new Set([...stored.keys(), ...records.keys()])) {
    const ids = new Set([
      ...confirmedEventIds(stored.get(roundId)?.entries ?? []),
      ...confirmedEventIds(records.get(roundId)?.items ?? []),
    ]);
    covered.set(roundId, [...ids]);
  }
  const targets = [...stored]
    .filter(([, group]) => isRetainedForRefresh(group))
    .map(([roundId]) => roundId);
  return { userId, targets, covered };
}

// 一括の取得の結果(返ったラウンド)を受け入れる内容。受け入れないときはnull。
// 返ったラウンドは写しにし、返らなかった対象は見つからないとして受け入れる。
export function acceptBulk(
  ticket: BulkTicket,
  receipt: Receipt<readonly ServerRound[]>,
): Map<string, Acceptance> | null {
  if (!isSameUser(ticket, receipt)) return null;
  const covered = (roundId: string) => ticket.covered.get(roundId) ?? [];
  const accepted = new Map<string, Acceptance>();
  for (const round of receipt.data) {
    accepted.set(round.id, {
      base: baseOfServerRound(round, receipt.fetchedBy),
      covered: covered(round.id),
    });
  }
  for (const roundId of ticket.targets) {
    if (!accepted.has(roundId)) {
      accepted.set(roundId, { base: null, covered: covered(roundId) });
    }
  }
  return accepted;
}
