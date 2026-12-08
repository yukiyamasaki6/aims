"use client";

import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from "react";

// アプリの中のリンクを押したときに、その経路へ移る処理。
type Follow = (path: string) => void;

// 既定は、履歴を積んで画面を切り替えるだけの移動。アプリの入口は、新しい版への切り替えを含む移動を渡す。
const FollowContext = createContext<Follow>((path) =>
  window.history.pushState(null, "", path),
);

// アプリの中のリンクを押したときの移動を、入口から渡す。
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
          follow(href);
      }}
    />
  );
}
