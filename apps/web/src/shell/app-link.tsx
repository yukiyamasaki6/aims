"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useMemo,
} from "react";

type LinkOperations = {
  // アプリの中のリンクを押したときに、その経路へ移る処理。
  follow: (path: string) => void;
  // 移動の持ち主を通さずに画面を移す・覆う操作(ロゴのリンク、設定を開く)の始まり。待っている移動をやめる。
  begin?: () => void;
};

const LinkContext = createContext<LinkOperations | null>(null);

// アプリの中のリンクを押したときの移動(新しい版への切り替えを含む)と、待っている移動をやめる処理を、入口から渡す。
export function AppLinkProvider({
  follow,
  begin,
  children,
}: LinkOperations & { children: ReactNode }) {
  const value = useMemo(() => ({ follow, begin }), [follow, begin]);
  return <LinkContext.Provider value={value}>{children}</LinkContext.Provider>;
}

const nothing = () => {};

export function useBeginMove(): () => void {
  return useContext(LinkContext)?.begin ?? nothing;
}

// アプリの中の画面へのリンク。押すと、ページを読み込み直さずに移る(移り方は`follow`が決める)。
// 修飾キーつきの押下(別のタブ・ウィンドウで開く操作など)は、ブラウザに任せる。
export function AppLink({
  href,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  const operations = useContext(LinkContext);
  if (!operations) throw new Error("AppLinkProvider がありません。");
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        operations.follow(href);
      }}
    />
  );
}
