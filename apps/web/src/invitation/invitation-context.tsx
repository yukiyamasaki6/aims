"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { BrowserInvitation } from "./browser-invitation";

const InvitationContext = createContext<BrowserInvitation | null>(null);

// 招待のダイアログへ、招待リンクの受け渡しの機能を渡す。
export function InvitationProvider({
  invitation,
  children,
}: {
  invitation: BrowserInvitation;
  children: ReactNode;
}) {
  return (
    <InvitationContext.Provider value={invitation}>
      {children}
    </InvitationContext.Provider>
  );
}

export function useInvitation(): BrowserInvitation {
  const invitation = useContext(InvitationContext);
  if (!invitation) throw new Error("InvitationProvider がありません。");
  return invitation;
}
