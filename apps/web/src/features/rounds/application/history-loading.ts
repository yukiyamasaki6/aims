import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { HistoryPeople } from "../domain/history-people";
import type { HistoryInput } from "../domain/history-view-state";
import {
  deletedRoundIdsOf,
  type HistoryPageCursor,
  type LoadedRoundsList,
} from "../domain/round-list";
import type { RoundFetching } from "./round-fetching";
import type { RoundRecordHub } from "./round-record-hub";

// 点数一覧の取得。
export type HistoryLoading = {
  // 履歴の1ページ。条件と続きの位置(先頭のページはnull)で取得した結果に、端末の列で削除済みのラウンドのIDを添えて返す。取得の手続きがFETCH_TIMEOUT_MSで打ち切る。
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
};

async function deletedIds(deps: Deps): Promise<Set<string>> {
  return deletedRoundIdsOf(await deps.hub.readList());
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
  return {
    loadList: (input, after) => listDetail(deps, input, after),
    loadPeople: () => deps.fetching.fetchHistoryPeople(),
    readDeleted: () => deletedIds(deps),
  };
}
