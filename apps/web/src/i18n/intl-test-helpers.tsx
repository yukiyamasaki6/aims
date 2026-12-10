import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { strictIntlConfig } from "./translator-test-helpers";

// 画面の部品のテストで、文言を読む部品を包む提供の部品。見つからないキーと書式の誤りは例外にする。
export function IntlTestProvider({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider {...strictIntlConfig}>
      {children}
    </NextIntlClientProvider>
  );
}
