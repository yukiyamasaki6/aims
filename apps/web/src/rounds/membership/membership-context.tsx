"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { Membership } from "./membership";

const MembershipContext = createContext<Membership | null>(null);

// ラウンドの画面の集合へ、アプリで1つの所有者の操作の手続きを渡す。
export function MembershipProvider({
  membership,
  children,
}: {
  membership: Membership;
  children: ReactNode;
}) {
  return (
    <MembershipContext.Provider value={membership}>
      {children}
    </MembershipContext.Provider>
  );
}

export function useMembership(): Membership {
  const membership = useContext(MembershipContext);
  if (!membership) throw new Error("MembershipProvider がありません。");
  return membership;
}
