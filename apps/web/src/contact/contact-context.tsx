"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { ContactEnvironment } from "./browser-contact";

const ContactContext = createContext<ContactEnvironment | null>(null);

// 連絡先の操作へ、入口が生成したブラウザの取っ手を渡す。
export function ContactProvider({
  contact,
  children,
}: {
  contact: ContactEnvironment;
  children: ReactNode;
}) {
  return (
    <ContactContext.Provider value={contact}>
      {children}
    </ContactContext.Provider>
  );
}

export function useContact(): ContactEnvironment {
  const contact = useContext(ContactContext);
  if (!contact) throw new Error("ContactProvider がありません。");
  return contact;
}
