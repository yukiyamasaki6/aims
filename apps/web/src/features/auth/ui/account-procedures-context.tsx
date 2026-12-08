"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { AccountSummaryStore } from "../application/account-summary-store";
import type { ChangeEmail } from "../application/change-email";
import type { DeleteAccount } from "../application/delete-account";
import type { LinkGoogle } from "../application/link-google";

// 設定の分類「アカウント」が使う、アプリで1つの手続きと、表示に使うアカウントの概要の記録。
export type AccountProcedures = {
  changeEmail: ChangeEmail;
  deleteAccount: DeleteAccount;
  linkGoogle: LinkGoogle;
  summaries: AccountSummaryStore;
};

const AccountProceduresContext = createContext<AccountProcedures | null>(null);

// 設定パネルの入口へ、アプリの入口が生成した手続きを渡す。
export function AccountProceduresProvider({
  procedures,
  children,
}: {
  procedures: AccountProcedures;
  children: ReactNode;
}) {
  return (
    <AccountProceduresContext.Provider value={procedures}>
      {children}
    </AccountProceduresContext.Provider>
  );
}

export function useAccountProcedures(): AccountProcedures {
  const procedures = useContext(AccountProceduresContext);
  if (!procedures) throw new Error("AccountProceduresProvider がありません。");
  return procedures;
}
