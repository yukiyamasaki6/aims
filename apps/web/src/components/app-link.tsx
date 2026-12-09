"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from "react";

// アプリの中のリンクを押したときに、その経路へ移る処理。
type Follow = (path: string) => void;

const FollowContext = createContext<Follow | null>(null);

// アプリの中のリンクを押したときの移動(新しい版への切り替えを含む)を、入口から渡す。
export function AppLinkProvider({
  follow,
  children,
}: {
  follow: Follow;
  children: ReactNode;
}) {
  return (
    <FollowContext.Provider value={follow}>{children}</FollowContext.Provider>
  );
}

// アプリの中の画面へのリンク。押すと、ページを読み込み直さずに移る(移る方法は入口が決める)。
// 修飾キーつきの押下(別のタブ・ウィンドウで開く操作など)は、ブラウザに任せる。表示中と同じURL(パスとクエリ)へは移らず、履歴も積まない。
export function AppLink({
  href,
  onClick,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  const follow = useContext(FollowContext);
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (href !== window.location.pathname + window.location.search)
          follow?.(href);
      }}
    />
  );
}
