// 所属するチームとそのメンバーの一覧と、その読み直し。ページのメモリに持ち、端末には保存しない。
import type { FetchResult } from "@/action";
import type { PeopleTeam } from "./people";

export function createTeamList(load: () => Promise<FetchResult<PeopleTeam[]>>) {
  // 最後に読めた一覧。まだ無ければnull。
  let teams: PeopleTeam[] | null = null;
  const listeners = new Set<() => void>();
  // 最後に始めた読み直しの番号。古い読み直しの結果は捨てる。
  let latest = 0;

  return {
    // 一覧が変わらない間は、同じ参照を返す。
    read: () => teams,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // 読み直す。失敗しても、読めた一覧を保つ。
    refresh() {
      latest += 1;
      const started = latest;
      void load().then((result) => {
        if (started !== latest || result.status !== "ok") return;
        teams = result.data;
        for (const listener of listeners) listener();
      });
    },
  };
}
