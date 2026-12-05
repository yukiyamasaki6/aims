import type { FetchResult } from "../domain/fetch-status";
import { isUnknownToServer } from "../domain/round-opening";
import { isRetainedForRefresh } from "../domain/round-retention";
import { roundIdOfStream, roundStreamId } from "../domain/sync-events";
import type { FetchedRoundDetails, RoundFetching } from "./round-fetching";
import type { RoundRecordHub } from "./round-record-hub";

// 取得の結果を端末の記録へ反映する。返ったラウンドはベースにし、返らなかった保持のラウンドは保存を消して記録を削除済みにする。
// 全ての反映を待って解決する。利用者の照合は記録のハブが行う(取得の利用者と違えば、端末へ保存しない)。
async function commitRoundDetails(
  hub: Pick<RoundRecordHub, "commit">,
  fetched: FetchedRoundDetails,
  retained: readonly string[],
  generation: string | null,
): Promise<void> {
  const { rounds, startedAt, userId } = fetched;
  const commits: Promise<unknown>[] = [];
  for (const [roundId, detail] of rounds) {
    commits.push(
      hub.commit(
        roundStreamId(roundId),
        detail.base,
        detail.startedAt,
        detail.userId,
        generation,
      ),
    );
  }
  for (const roundId of retained) {
    if (!rounds.has(roundId)) {
      const streamId = roundStreamId(roundId);
      commits.push(hub.commit(streamId, null, startedAt, userId, generation));
    }
  }
  await Promise.all(commits);
}

// 端末が保持するラウンドのID。保存の取り直しの対象(削除されておらず作成が確定しているもの)と、メモリで古い写しのベースを持つもの。保存を読めないときは投げる。
async function retainedRoundIds(
  hub: Pick<RoundRecordHub, "readStored" | "staleStreams">,
): Promise<string[]> {
  const stored = await hub.readStored();
  const streamIds = new Set<string>();
  for (const [streamId, group] of stored) {
    if (isRetainedForRefresh(group)) streamIds.add(streamId);
  }
  for (const streamId of hub.staleStreams()) streamIds.add(streamId);
  return [...streamIds].map(roundIdOfStream);
}

// ベースの取得と反映。取り直しの制御(`round-refresh-control.ts`)から呼ばれる。
export function createRoundBaseRefreshing(deps: {
  hub: Pick<
    RoundRecordHub,
    | "adoptSyncGeneration"
    | "clearDiverged"
    | "commit"
    | "readStored"
    | "record"
    | "staleStreams"
    | "syncGeneration"
  >;
  fetching: Pick<
    RoundFetching,
    "fetchRoundDetail" | "fetchRoundDetails" | "fetchSyncGeneration"
  >;
}) {
  const { hub, fetching } = deps;

  // サーバーの同期の世代を端末の記録へ取り込む。読めないときは何もしない。
  async function adoptServerGeneration(): Promise<void> {
    const fetched = await fetching.fetchSyncGeneration();
    if (fetched.status === "ok") await hub.adoptSyncGeneration(fetched.data);
  }

  // 同期の世代を取り込んでから、入力中のラウンドと、端末が保持するラウンドを、まとめて取得して端末の記録へ反映する。
  // 取得や反映に失敗しても何もしない(次の契機で取り直す)。
  async function refreshAll(): Promise<void> {
    try {
      await adoptServerGeneration();
      const retained = await retainedRoundIds(hub);
      const generation = hub.syncGeneration();
      const fetched = await fetching.fetchRoundDetails(retained);
      if (fetched.status === "ok") {
        await commitRoundDetails(hub, fetched.data, retained, generation);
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
    // 取得の開始時点の記録で求める(取得中に作成が確定しても、削除と扱わない)。
    const unknown = isUnknownToServer(hub.record(streamId));
    const generation = hub.syncGeneration();
    const fetched = await fetching.fetchRoundDetail(id);
    if (fetched.status === "not-found") {
      if (!unknown) {
        const { startedAt, userId } = fetched;
        await hub.commit(streamId, null, startedAt, userId, generation);
      }
      return { status: "not-found" };
    }
    if (fetched.status !== "ok") return fetched;
    await hub.commit(
      streamId,
      fetched.data.base,
      fetched.data.startedAt,
      fetched.data.userId,
      generation,
    );
    return { status: "ok", data: null };
  }

  return { refreshAll, refreshRound };
}

export type RoundBaseRefreshing = ReturnType<typeof createRoundBaseRefreshing>;
