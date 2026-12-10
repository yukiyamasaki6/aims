"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useSyncExternalStore,
} from "react";
import type { LocalList, RoundView } from "./core";
import type { RoundRecords } from "./round-records";

const RoundRecordsContext = createContext<RoundRecords | null>(null);

// サーバーの描画と水和の間は、端末の記録を読まない(読み込み中として描く)。
const LOADING: RoundView = { kind: "loading" };

// ラウンドの画面の集合へ、アプリで1つの端末の記録の所有者を渡す。
export function RoundRecordsProvider({
  records,
  children,
}: {
  records: RoundRecords;
  children: ReactNode;
}) {
  return (
    <RoundRecordsContext.Provider value={records}>
      {children}
    </RoundRecordsContext.Provider>
  );
}

export function useRoundRecords(): RoundRecords {
  const records = useContext(RoundRecordsContext);
  if (!records) throw new Error("RoundRecordsProvider がありません。");
  return records;
}

// ラウンド1つの表示の値を購読する。購読は取得を始めない。
export function useRoundView(roundId: string): RoundView {
  const records = useRoundRecords();
  const subscribe = useCallback(
    (listener: () => void) => records.watchRound(roundId, listener),
    [records, roundId],
  );
  return useSyncExternalStore(
    subscribe,
    () => records.round(roundId),
    () => LOADING,
  );
}

// 端末の一覧を購読する。読み込みの前(サーバーの描画と水和を含む)はnull。購読は取得を始めない。
export function useLocalList(): LocalList | null {
  const records = useRoundRecords();
  return useSyncExternalStore(records.watchList, records.list, () => null);
}
