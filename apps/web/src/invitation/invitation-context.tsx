"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { PageNavigation } from "@/shell";
import type { BrowserInvitation } from "./browser-invitation";

// 招待の受け渡しの機能と、コードの入力・参加の後の移動と、参加の画面の準備の結果。
type InvitationContextValue = {
  invitation: BrowserInvitation;
  navigation: Pick<
    PageNavigation,
    "begin" | "go" | "replace" | "arrival" | "watch"
  >;
};

const InvitationContext = createContext<InvitationContextValue | null>(null);

// 招待のダイアログと参加の画面へ、招待リンクの受け渡しの機能と、移動を渡す。
export function InvitationProvider({
  invitation,
  navigation,
  children,
}: InvitationContextValue & { children: ReactNode }) {
  return (
    <InvitationContext.Provider value={{ invitation, navigation }}>
      {children}
    </InvitationContext.Provider>
  );
}

function useInvitationContext(): InvitationContextValue {
  const value = useContext(InvitationContext);
  if (!value) throw new Error("InvitationProvider がありません。");
  return value;
}

export function useInvitation(): BrowserInvitation {
  return useInvitationContext().invitation;
}

// 参加の画面へ進む(履歴を積む)・参加の画面を置き換えて移る。ページは読み込み直さない。
export function useInvitationNavigation() {
  return useInvitationContext().navigation;
}
