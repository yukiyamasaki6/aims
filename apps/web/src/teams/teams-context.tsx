"use client";

import { createContext, type ReactNode, useContext } from "react";
import { useFetchResult } from "@/ui";
import type { Teams } from "./teams";

const TeamsContext = createContext<Teams | null>(null);

// チームの画面へ、読み込みと操作の手続きと、通信の復帰の合図を渡す。
export function TeamsProvider({
  teams,
  children,
}: {
  teams: Teams;
  children: ReactNode;
}) {
  return (
    <TeamsContext.Provider value={teams}>{children}</TeamsContext.Provider>
  );
}

export function useTeams(): Teams {
  const teams = useContext(TeamsContext);
  if (!teams) throw new Error("TeamsProvider がありません。");
  return teams;
}

// 画面のデータの読み込み。オフラインの表示の間は、通信の復帰で読み込み直す。`load`は表示の開始時、`retry`、`reload`のときだけ呼ぶ。
export function useTeamData<R extends { status: string }>(
  load: () => Promise<R>,
) {
  return useFetchResult(load, useTeams().whenOnline);
}
