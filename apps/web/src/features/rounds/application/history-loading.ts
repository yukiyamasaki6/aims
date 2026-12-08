import type { Clock } from "@/lib/clock/contract/clock";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import type { FetchResult } from "../domain/fetch-status";
import type { HistoryPeople } from "../domain/history-people";
import type { HistoryInput } from "../domain/history-view-state";
import {
  deletedRoundIdsOf,
  type HistoryPageCursor,
  type LoadedRoundsList,
  snapshotsByRoundId,
} from "../domain/round-list";
import type { RoundFetching } from "./round-fetching";
import type { RoundRecordHub } from "./round-record-hub";
import { withinFetchTimeout } from "./time-limit";

// 点数一覧の取得。
export type HistoryLoading = {
  // 履歴の1ページ。条件と続きの位置(先頭のページはnull)で取得した結果に、端末の列で削除済みのラウンドのIDを添えて返す。1ページごとにFETCH_TIMEOUT_MSで打ち切る(端末の記録の読み出しが止まる場合を含む)。
  loadList(
    input: HistoryInput,
    after: HistoryPageCursor | null,
  ): Promise<FetchResult<LoadedRoundsList>>;
  // 「チーム」「ユーザー」の選択肢を取得する。FETCH_TIMEOUT_MSで打ち切る。
  loadPeople(): Promise<FetchResult<HistoryPeople>>;
  // 取得せずに、端末の列で削除済みのラウンドのIDだけを返す。戻ったときの表示に使う。
  readDeleted(): Promise<Set<string>>;
};

type Deps = {
  hub: Pick<RoundRecordHub, "readList">;
  fetching: Pick<RoundFetching, "fetchRoundsList" | "fetchHistoryPeople">;
  clock: Clock;
  connectivity: Connectivity;
};

async function deletedIds(deps: Deps): Promise<Set<string>> {
  return deletedRoundIdsOf(snapshotsByRoundId(await deps.hub.readList()));
}

async function listDetail(
  deps: Deps,
  input: HistoryInput,
  after: HistoryPageCursor | null,
): Promise<FetchResult<LoadedRoundsList>> {
  const deleted = await deletedIds(deps);
  const page = await deps.fetching.fetchRoundsList(input, after);
  if (page.status !== "ok") return page;
  return { status: "ok", data: { ...page.data, deleted } };
}

export function createHistoryLoading(deps: Deps): HistoryLoading {
  const { clock, connectivity } = deps;
  return {
    loadList: (input, after) =>
      withinFetchTimeout(clock, connectivity, listDetail(deps, input, after)),
    loadPeople: () => deps.fetching.fetchHistoryPeople(),
    readDeleted: () => deletedIds(deps),
  };
}
