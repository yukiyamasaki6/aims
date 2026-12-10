"use client";

import { createContext, type ReactNode, useContext } from "react";
import { useFetchResult } from "@/hooks/use-fetch-result";
import type { TeamCommands } from "../application/team-commands";

type TeamProcedures = {
  commands: TeamCommands;
  // 今オンラインなら直ちに、オフラインなら次の復帰で1回だけ合図を呼ぶ。返す関数で取り消す。参照は変わらない。
  whenOnline: (listener: () => void) => () => void;
};

const TeamProceduresContext = createContext<TeamProcedures | null>(null);

// チームの画面へ、読み込みと操作の手続きと、通信の復帰の合図を渡す。
export function TeamCommandsProvider({
  commands,
  whenOnline,
  children,
}: TeamProcedures & { children: ReactNode }) {
  return (
    <TeamProceduresContext.Provider value={{ commands, whenOnline }}>
      {children}
    </TeamProceduresContext.Provider>
  );
}

function useTeamProcedures(): TeamProcedures {
  const procedures = useContext(TeamProceduresContext);
  if (!procedures) throw new Error("TeamCommandsProvider がありません。");
  return procedures;
}

export function useTeamCommands(): TeamCommands {
  return useTeamProcedures().commands;
}

// 画面のデータの読み込み。オフラインの表示の間は、通信の復帰で読み込み直す。`load`は表示の開始時、`retry`、`reload`のときだけ呼ぶ。
export function useTeamData<R extends { status: string }>(
  load: () => Promise<R>,
) {
  return useFetchResult(load, useTeamProcedures().whenOnline);
}
