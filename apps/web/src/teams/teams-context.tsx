"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { PageNavigation } from "@/shell";
import type { PeopleTeam } from "./people";
import type { Teams } from "./teams";

type TeamsContextValue = {
  teams: Teams;
  navigation: Pick<
    PageNavigation,
    "begin" | "go" | "replace" | "arrival" | "watch"
  >;
};

const TeamsContext = createContext<TeamsContextValue | null>(null);

// チームの画面へ、読み込みと操作の手続きと、通信の復帰の合図と、作成・脱退・削除の後の移動と画面の準備の結果を渡す。
export function TeamsProvider({
  teams,
  navigation,
  children,
}: TeamsContextValue & { children: ReactNode }) {
  const value = useMemo(() => ({ teams, navigation }), [teams, navigation]);
  return (
    <TeamsContext.Provider value={value}>{children}</TeamsContext.Provider>
  );
}

function useTeamsContext(): TeamsContextValue {
  const value = useContext(TeamsContext);
  if (!value) throw new Error("TeamsProvider がありません。");
  return value;
}

export function useTeams(): Teams {
  return useTeamsContext().teams;
}

// 作成の後にチームの画面へ進む(履歴を積む)・脱退と削除の後に参加と作成の入力の画面へ置き換えで移る。ページは読み込み直さない。
export function useTeamsNavigation() {
  return useTeamsContext().navigation;
}

const UNREAD = () => null;

// 所属するチームとそのメンバーの一覧。まだ読めていなければnull。読み込みは始めない。
export function useTeamList(): PeopleTeam[] | null {
  const { list } = useTeams();
  return useSyncExternalStore(list.subscribe, list.read, UNREAD);
}
