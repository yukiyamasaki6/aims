"use client";

import { createContext, type ReactNode, useContext } from "react";
import type { Account } from "./create-account";

const AccountContext = createContext<Account | null>(null);

// サインインの画面と設定の分類「アカウント」へ、入口が生成したアカウントの手続きを渡す。
export function AccountProvider({
  account,
  children,
}: {
  account: Account;
  children: ReactNode;
}) {
  return (
    <AccountContext.Provider value={account}>
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount(): Account {
  const account = useContext(AccountContext);
  if (!account) throw new Error("AccountProvider がありません。");
  return account;
}
