import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import type { FetchResult } from "../domain/fetch-status";
import type { QueryOutcome } from "../domain/query-outcome";
import type {
  RoundMemberOutcome,
  RoundMembersSource,
  RoundMemberWrite,
} from "../domain/round-members";
import { outboxOf } from "../domain/round-record";
import { originPathOf, type RoundOrigin } from "../domain/round-routes";
import { roundStreamId } from "../domain/sync-events";
import type { ContentFetcher } from "./content-fetcher";
import type { HistoryPagesMemory } from "./history-pages-memory";
import type { RoundBaseRefreshing } from "./round-base-refreshing";
import type { RoundFetching } from "./round-fetching";
import type { RoundRecordHub } from "./round-record-hub";

// 所有者の追加と追加の取り消し、射手の番号の変更、ラウンドから抜けるの書き込みと、追加を取り消せる所有者の読み出しの約束。拒否(権限が無い、ほかに所有者がいない)は`applied: false`の値で返し、失敗にしない。
export type RoundMemberGateway = {
  addOwner(
    roundId: string,
    userId: string,
  ): Promise<QueryOutcome<RoundMemberWrite>>;
  // 呼び出し元が今、追加を取り消せる所有者のID。
  cancellableOwnerIds(roundId: string): Promise<QueryOutcome<string[]>>;
  // 呼び出し元が加えた所有者の追加を取り消す。
  cancelAddition(
    roundId: string,
    userId: string,
  ): Promise<QueryOutcome<RoundMemberWrite>>;
  // `shooterNumber`がnullなら番号を外す。
  setNumber(
    roundId: string,
    userId: string,
    shooterNumber: number | null,
  ): Promise<QueryOutcome<RoundMemberWrite>>;
  // 呼び出し元がラウンドの所有者から抜ける。
  leave(roundId: string): Promise<QueryOutcome<RoundMemberWrite>>;
};

// 所有者の追加と追加の取り消し、射手の番号の変更、ラウンドから抜けるは、通信できるときだけ、その場で行う。端末の操作の列には載せない。
export type RoundMemberCommands = {
  // 所有者のダイアログを開くときに、ラウンドを取り直し、チームのメンバーと追加を取り消せる所有者を取得する。
  load(roundId: string): Promise<FetchResult<RoundMembersSource>>;
  addOwner(roundId: string, userId: string): Promise<RoundMemberOutcome>;
  cancelAddition(roundId: string, userId: string): Promise<RoundMemberOutcome>;
  setNumber(
    roundId: string,
    userId: string,
    shooterNumber: number | null,
  ): Promise<RoundMemberOutcome>;
  // 抜ける。端末にこのラウンドの送信待ちの記録がある間は、呼び出さずに`UNSENT_RECORDS`を返す。端末の保存を読めないときも呼び出さず、失敗の結果を返す。成功したら、画面が残っている(`isCurrent`)ときは遷移元(`origin`)へ置き換えて移り、端末のベースの取り直しは待たない。
  leave(
    roundId: string,
    origin: RoundOrigin,
    isCurrent: () => boolean,
  ): Promise<RoundMemberOutcome>;
  // 一覧のカードから抜ける。拒否の条件は`leave`と同じで、成功しても移らず、端末のベースの取り直しを待って返す(取り直しの失敗は示さない)。
  leaveInPlace(roundId: string): Promise<RoundMemberOutcome>;
};

type Deps = {
  content: ContentFetcher;
  gateway: RoundMemberGateway;
  fetching: Pick<RoundFetching, "fetchHistoryPeople">;
  refreshing: Pick<RoundBaseRefreshing, "refreshRound">;
  pageNavigation: Pick<PageNavigation, "replace">;
  historyPagesMemory: Pick<HistoryPagesMemory, "clear">;
  hub: Pick<RoundRecordHub, "record" | "readStored">;
};

// 送信待ちの記録があるため、抜けるを呼び出さなかった結果。
const REFUSED_UNSENT: RoundMemberOutcome = {
  write: { status: "ok", data: { applied: false, reason: "UNSENT_RECORDS" } },
  refresh: null,
};

// 端末の保存を読めず送信待ちの有無を確かめられないため、抜けるを呼び出さなかった結果。
const FAILED_UNREADABLE: RoundMemberOutcome = {
  write: { status: "error", reason: "failed" },
  refresh: null,
};

// 端末に、このラウンドの送信待ち(サーバーで確定していない)の操作があるか。このタブの記録(保存の完了前を含む)と、端末の保存(ほかのタブが保存した操作を含む)の両方を見る。
async function hasUnsent(hub: Deps["hub"], roundId: string): Promise<boolean> {
  const streamId = roundStreamId(roundId);
  if (outboxOf(hub.record(streamId)).length > 0) return true;
  const stored = (await hub.readStored()).get(streamId);
  return (
    stored?.entries.some((entry) => entry.confirmedFields === undefined) ??
    false
  );
}

function refresh(deps: Deps, roundId: string): Promise<FetchResult<null>> {
  return deps.refreshing
    .refreshRound(roundId)
    .catch(() => ({ status: "error", reason: "failed" }));
}

// 通信できない場合を除き、失敗でも端末のベースを取り直し(時間切れでも効いた可能性がある)、完了を待って返す。
async function refreshAfter(
  deps: Deps,
  roundId: string,
  write: FetchResult<RoundMemberWrite>,
): Promise<RoundMemberOutcome> {
  return {
    write,
    refresh: write.status === "offline" ? null : await refresh(deps, roundId),
  };
}

async function writeAndRefresh(
  deps: Deps,
  roundId: string,
  run: () => Promise<QueryOutcome<RoundMemberWrite>>,
): Promise<RoundMemberOutcome> {
  return refreshAfter(deps, roundId, await deps.content.fetchContent(run));
}

const fetchCancellableIds = (deps: Deps, roundId: string) =>
  deps.content.fetchContent(() => deps.gateway.cancellableOwnerIds(roundId));

// 所有者を増減する操作。通信できない場合を除き、記憶した点数一覧の表示(削除の項目の有無を含む)は変更の前のものになるため捨てる。
// ラウンドを取り直せたら、追加を取り消せる所有者も取り直す。その失敗は、取り直しの失敗にする。
async function changeOwners(
  deps: Deps,
  roundId: string,
  run: () => Promise<QueryOutcome<RoundMemberWrite>>,
): Promise<RoundMemberOutcome> {
  const outcome = await writeAndRefresh(deps, roundId, run);
  if (outcome.write.status !== "offline") deps.historyPagesMemory.clear();
  if (outcome.refresh?.status !== "ok") return outcome;
  const ids = await fetchCancellableIds(deps, roundId);
  return ids.status === "ok"
    ? { ...outcome, cancellableIds: ids.data }
    : { ...outcome, refresh: ids };
}

// ラウンドの取り直しの結果は表示しないため、取得した内容の結果を返す。
async function loadSource(
  deps: Deps,
  roundId: string,
): Promise<FetchResult<RoundMembersSource>> {
  const [people, ids] = await Promise.all([
    deps.fetching.fetchHistoryPeople(),
    fetchCancellableIds(deps, roundId),
    refresh(deps, roundId),
  ]);
  if (people.status !== "ok") return people;
  if (ids.status !== "ok") return ids;
  return {
    status: "ok",
    data: { people: people.data, cancellableIds: ids.data },
  };
}

// 抜ける。抜けられたら`afterLeft`を待つ。記憶した点数一覧の表示は、抜ける前のものなので捨てる。
async function leaveRound(
  deps: Deps,
  roundId: string,
  afterLeft: () => Promise<void>,
): Promise<RoundMemberOutcome> {
  // 抜けた後に送る操作は権限が無く捨てられるため、送信が終わるまで抜けない。
  const unsent = await hasUnsent(deps.hub, roundId).catch(() => null);
  if (unsent === null) return FAILED_UNREADABLE;
  if (unsent) return REFUSED_UNSENT;
  const write = await deps.content.fetchContent(() =>
    deps.gateway.leave(roundId),
  );
  if (write.status !== "ok" || !write.data.applied) {
    return refreshAfter(deps, roundId, write);
  }
  deps.historyPagesMemory.clear();
  await afterLeft();
  return { write, refresh: null };
}

// 詳細から抜けた後。取り直すと画面が読むだけに切り替わり、遷移の要否を問えなくなるため、先に遷移してから取り直す(完了は待たない)。
// 取り直しで、端末のベースは読むだけになるか消え、ホームの一覧から除かれる。
function leaveToOrigin(
  deps: Deps,
  roundId: string,
  origin: RoundOrigin,
  isCurrent: () => boolean,
) {
  return leaveRound(deps, roundId, async () => {
    if (isCurrent()) deps.pageNavigation.replace(originPathOf(origin));
    void refresh(deps, roundId);
  });
}

export function createRoundMemberCommands(deps: Deps): RoundMemberCommands {
  const { gateway } = deps;
  return {
    load: (roundId) => loadSource(deps, roundId),
    addOwner: (roundId, userId) =>
      changeOwners(deps, roundId, () => gateway.addOwner(roundId, userId)),
    cancelAddition: (roundId, userId) =>
      changeOwners(deps, roundId, () =>
        gateway.cancelAddition(roundId, userId),
      ),
    setNumber: (roundId, userId, shooterNumber) =>
      writeAndRefresh(deps, roundId, () =>
        gateway.setNumber(roundId, userId, shooterNumber),
      ),
    leave: (roundId, origin, isCurrent) =>
      leaveToOrigin(deps, roundId, origin, isCurrent),
    leaveInPlace: (roundId) =>
      leaveRound(deps, roundId, async () => {
        await refresh(deps, roundId);
      }),
  };
}
