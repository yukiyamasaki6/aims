"use client";

import { ActionRowList } from "@/ui";
import { useContact } from "./contact-context";
import { ContactLink } from "./contact-link";

// 設定パネルの分類「お問い合わせ」の本文。「不具合報告」と「改善要望」の2つの行を並べる。
export function ContactSettings() {
  const contact = useContact();
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-xl px-8 pt-4 pb-8">
        <ActionRowList>
          <ContactLink kind="bug" contact={contact} />
          <ContactLink kind="request" contact={contact} />
        </ActionRowList>
      </div>
    </div>
  );
}
