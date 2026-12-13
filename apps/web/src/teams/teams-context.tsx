"use client";

import { createContext, type ReactNode, useContext } from "react";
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
