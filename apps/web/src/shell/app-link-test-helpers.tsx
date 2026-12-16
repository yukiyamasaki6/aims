import type { ReactNode } from "react";
import { AppLinkProvider } from "./app-link";

// アプリの中のリンクを描くテストで、入口が渡す移動の代わりに、何もしない移動を提供する部品。
export function AppLinkTestProvider({ children }: { children: ReactNode }) {
  return <AppLinkProvider follow={() => {}}>{children}</AppLinkProvider>;
}
