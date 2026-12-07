import type { FetchResult } from "../domain/fetch-status";
import type { RecordBase } from "../domain/round-base";
import { isUnknownToServer } from "../domain/round-opening";
import { confirmedEventIds } from "../domain/round-record";
import { isRetainedForRefresh } from "../domain/round-retention";
import { roundIdOfStream, roundStreamId } from "../domain/sync-events";
import type { FetchedRoundDetails, RoundFetching } from "./round-fetching";
import type { RoundRecordHub } from "./round-record-hub";

type RoundStoreGroups = Awaited<ReturnType<RoundRecordHub["readStored"]>>;

// 取得の結果を端末の記録へ反映する。返ったラウンドはベースにし、返らなかった保持のラウンドは保存を消して記録を削除済みにする。
// 列ごとに、取得を始める前に確定していた操作(`covered`)を外す。
// 全ての反映を待って解決する。利用者の照合は記録のハブが行う(取得の利用者と違えば、端末へ保存しない)。
async function commitRoundDetails(
  hub: Pick<RoundRecordHub, "commit">,
  fetched: FetchedRoundDetails,
  retained: readonly string[],
  covered: ReadonlyMap<string, readonly string[]>,
): Promise<void> {
  const { rounds, userId } = fetched;
  const commit = (roundId: string, base: RecordBase) => {
    const streamId = roundStreamId(roundId);
    return hub.commit(streamId, base, userId, covered.get(streamId) ?? []);
  };
  const commits = [...rounds].map(([roundId, detail]) =>
    commit(roundId, detail.base),
  );
  for (const roundId of retained) {
    if (!rounds.has(roundId)) commits.push(commit(roundId, null));
  }
  await Promise.all(commits);
}

// 一括の取得の対象のラウンドのID。保存の組のうち、取り直しの対象(削除されておらず作成が確定しているもの)。
function retainedRoundIds(stored: RoundStoreGroups): string[] {
  return [...stored]
    .filter(([, group]) => isRetainedForRefresh(group))
    .map(([streamId]) => roundIdOfStream(streamId));
}

// 列ごとの、取得を始める前に確定していた操作。保存の組の確定済みの操作(別のタブが確定したものを含む)と、メモリの記録の確定済みの操作(保存への確定の印の書き込みが終わっていないものを含む)。
function confirmedBeforeFetch(
  hub: Pick<RoundRecordHub, "record" | "streams">,
  stored: RoundStoreGroups,
): Map<string, string[]> {
  const covered = new Map<string, string[]>();
  for (const streamId of new Set([...stored.keys(), ...hub.streams()])) {
    const ids = new Set([
      ...confirmedEventIds(stored.get(streamId)?.entries ?? []),
      ...confirmedEventIds(hub.record(streamId).items),
    ]);
    covered.set(streamId, [...ids]);
  }
  return covered;
}

// ベースの取得と反映。取り直しの制御(`round-refresh-control.ts`)から呼ばれる。
// 控え(取得を始める前に確定していた操作)は、取得の問い合わせを送る前に、同期的に作る。
export function createRoundBaseRefreshing(deps: {
  hub: Pick<
    RoundRecordHub,
    "clearDiverged" | "commit" | "readStored" | "record" | "streams"
  >;
  fetching: Pick<RoundFetching, "fetchRoundDetail" | "fetchRoundDetails">;
}) {
  const { hub, fetching } = deps;

  // 入力中のラウンドと、端末が保持するラウンドを、まとめて取得して端末の記録へ反映する。
  // 取得や反映に失敗しても何もしない(次の契機で取り直す)。
  async function refreshAll(): Promise<void> {
    try {
      const stored = await hub.readStored();
      const retained = retainedRoundIds(stored);
      const covered = confirmedBeforeFetch(hub, stored);
      const fetched = await fetching.fetchRoundDetails(retained);
      if (fetched.status === "ok") {
        await commitRoundDetails(hub, fetched.data, retained, covered);
      }
    } catch {
      // 失敗は何もしない。
    }
  }

  // 1つのラウンドを取得して端末の記録へ反映し、取得の結果を返す(ok の data は null。ベースは記録に入る)。
  // 取得(`fetchRoundDetail`)の失敗は値で返るため、取得の失敗では投げない。
  // 見つからないときは、サーバーに無いのでなければ(未確定の作成だけが起点でなければ)、保存を消して記録を削除済みにする。
  async function refreshRound(id: string): Promise<FetchResult<null>> {
    const streamId = roundStreamId(id);
    hub.clearDiverged(streamId);
    // 取得の開始時点の記録で求める(取得中に作成が確定しても、削除と扱わない。取得中に確定した操作は外さない)。
    const current = hub.record(streamId);
    const unknown = isUnknownToServer(current);
    const covered = confirmedEventIds(current.items);
    const fetched = await fetching.fetchRoundDetail(id);
    if (fetched.status === "not-found") {
      if (!unknown) await hub.commit(streamId, null, fetched.userId, covered);
      return { status: "not-found" };
    }
    if (fetched.status !== "ok") return fetched;
    await hub.commit(streamId, fetched.data.base, fetched.data.userId, covered);
    return { status: "ok", data: null };
  }

  return { refreshAll, refreshRound };
}

export type RoundBaseRefreshing = ReturnType<typeof createRoundBaseRefreshing>;
