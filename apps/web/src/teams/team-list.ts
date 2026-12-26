// 所属するチームの一覧の状態と、その読み直し。ページのメモリに持ち、端末には保存しない。
import type { FetchResult, WhenOnline } from "@/action";
import type { TeamSummary } from "./team";

// teams: 最後に読めた一覧(まだ無ければnull)。failure: 最後の読み込みの失敗。どちらもnullの間が読み込み中。
export type TeamListState = {
  teams: TeamSummary[] | null;
  failure: "offline" | "error" | null;
};

const INITIAL: TeamListState = { teams: null, failure: null };

export function createTeamList({
  load,
  whenOnline,
}: {
  load: () => Promise<FetchResult<TeamSummary[]>>;
  whenOnline: WhenOnline;
}) {
  let state = INITIAL;
  const listeners = new Set<() => void>();
  // 最後に始めた読み直しの番号。古い読み直しの結果は捨てる。
  let latest = 0;
  let stopWaiting = () => {};

  const set = (next: TeamListState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  // 表示を保ったまま読み直す。
  function refresh() {
    stopWaiting();
    latest += 1;
    const started = latest;
    const settle = (result: FetchResult<TeamSummary[]>) => {
      if (started !== latest) return;
      if (result.status === "ok") {
        set({ teams: result.data, failure: null });
        return;
      }
      set({ teams: state.teams, failure: result.status });
      // オフラインの失敗だけは、通信が戻ったときに読み直す。
      if (result.status === "offline") stopWaiting = whenOnline(refresh);
    };
    void load().then(settle, () => settle({ status: "error" }));
  }

  return {
    // 状態が変わらない間は、同じ参照を返す。
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    // 失敗の表示を消してから読み直す。
    retry() {
      set({ teams: state.teams, failure: null });
      refresh();
    },
  };
}
