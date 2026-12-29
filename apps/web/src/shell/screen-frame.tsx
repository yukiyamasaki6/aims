"use client";

import { createContext, type ReactNode, useContext } from "react";

// ヘッダー行の先頭に置くメニュー部品。文脈が無い(null)画面ではメニューを出さない。
const ScreenMenuContext = createContext<ReactNode>(null);

export function ScreenMenuProvider({
  menu,
  children,
}: {
  menu: ReactNode;
  children: ReactNode;
}) {
  return (
    <ScreenMenuContext.Provider value={menu}>
      {children}
    </ScreenMenuContext.Provider>
  );
}

// 画面のヘッダー枠。サインイン後の全画面と、公開の画面(紹介、文書)とサインイン画面が使う。左右の余白は6px、要素の間隔は2px。アイコンの枠32pxの内側の余白4pxを足すと、画面の端から最初のアイコンまでも、アイコン同士も、見た目の距離が約10pxになる。titleは現在地の名称で、h1の中に置き、余りの幅を受けて長い文字は省略する。枠の高さ(下線を含めて45px)は全画面で同じにし、遷移でヘッダーを動かさない。
// divider: ヘッダーの下線の有無(既定はあり)。公開の画面とサインイン画面は線を引かない。線が無くても枠の高さは変わらない。
// 本文領域の枠は高さを子に与えるだけで、スクロールしない。スクロールの有無と入れ物は各画面が決める。
export function ScreenFrame({
  title,
  leading,
  trailing,
  divider = true,
  children,
}: {
  title?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  divider?: boolean;
  children: ReactNode;
}) {
  const menu = useContext(ScreenMenuContext);
  return (
    <div className="flex h-full flex-col">
      <header
        className={`h-[45px] shrink-0 bg-card ${divider ? "border-b" : ""}`}
      >
        <div className="flex h-full w-full items-center gap-0.5 px-1.5">
          {menu}
          {leading}
          {title && (
            <h1 className="min-w-0 flex-1 truncate p-1.5 text-base leading-5">
              {title}
            </h1>
          )}
          {/* titleが無い画面では、余りの幅をtrailingに渡し、中で空きに応じて出し分けられるようにする。 */}
          {trailing && (
            <div
              className={`ml-auto flex items-center gap-0.5 ${title ? "" : "min-w-0 flex-1 justify-end"}`}
            >
              {trailing}
            </div>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  );
}
