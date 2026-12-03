"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { TeamCommands } from "../application/team-commands";

const TeamCommandsContext = createContext<TeamCommands | null>(null);

// チームの画面へ、読み込みと操作の手続きを渡す。
export function TeamCommandsProvider({
  commands,
  children,
}: {
  commands: TeamCommands;
  children: ReactNode;
}) {
  return (
    <TeamCommandsContext.Provider value={commands}>
      {children}
    </TeamCommandsContext.Provider>
  );
}

export function useTeamCommands(): TeamCommands {
  const commands = useContext(TeamCommandsContext);
  if (!commands) throw new Error("TeamCommandsProvider がありません。");
  return commands;
}
