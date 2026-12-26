// 水和の前の画面の再現。保存を読むスクリプトとスタイルを、サーバーの描画の結果とともに文書へ入れる。
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";

// 返す`close`は、入れた要素と、スクリプトが`<html>`に付けた属性を外す。
export function openBeforeHydration(options: {
  script: string;
  style: string;
  screen: ReactNode;
}) {
  const root = document.documentElement;
  const before = new Set(root.getAttributeNames());
  new Function(options.script)();
  const style = document.createElement("style");
  style.textContent = options.style;
  document.head.append(style);
  const container = document.createElement("div");
  container.innerHTML = renderToString(options.screen);
  document.body.append(container);
  return {
    container,
    close() {
      container.remove();
      style.remove();
      for (const name of root.getAttributeNames()) {
        if (!before.has(name)) root.removeAttribute(name);
      }
    },
  };
}
