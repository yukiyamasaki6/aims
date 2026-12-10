import { useEffect } from "react";

const APP_HEIGHT_VARIABLE = "--app-height";

// ソフトキーボードで縮まないレイアウトビューポート(interactiveWidget: resizes-visual)に対応する環境の代用の判定。
// iOS Safariは非対応で、高さを書くとキーボードでの縮み方が変わる恐れがあるため、書かない。
function supportsCompensation(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches &&
    "virtualKeyboard" in navigator
  );
}

// スタンドアロンでは、起動時に100dvhが可視の高さからずれることがある。
// 根の枠(body)の高さの変数を、キーボードで縮まないレイアウトビューポートの高さ(innerHeight)に差し替え、画面を枠に従わせる。
// ブラウザのタブでは何もせず、変数は既定の100dvhのままにする。
export function useAppHeight(): void {
  useEffect(() => {
    if (!supportsCompensation()) return;

    const update = () =>
      document.documentElement.style.setProperty(
        APP_HEIGHT_VARIABLE,
        `${window.innerHeight}px`,
      );

    update();
    window.addEventListener("resize", update);

    return () => {
      window.removeEventListener("resize", update);
    };
  }, []);
}
