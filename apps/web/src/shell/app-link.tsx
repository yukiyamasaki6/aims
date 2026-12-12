"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from "react";

// アプリの中のリンクを押したときに、その経路へ移る処理。replace: 履歴を積まず、今の履歴を置き換える。
type Follow = (path: string, replace: boolean) => void;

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
// 表示中と同じ画面(パス)でクエリだけが違うURLへは、履歴を置き換えて移る(同じ画面を開き直すたびに戻る先を増やさない)。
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
        const { pathname, search } = window.location;
        if (href === pathname + search) return;
        follow?.(
          href,
          new URL(href, window.location.href).pathname === pathname,
        );
      }}
    />
  );
}

export function useAppFollow() {
  return useContext(FollowContext);
}
