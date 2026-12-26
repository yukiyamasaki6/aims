// お知らせの帯を、最初の描画から出す。
// 静的なHTMLは端末の閉じた状態を知らないので、全てのお知らせを描く。<head>のスクリプトが、出す1件の`publishedAt`を<html>の属性に写し、スタイルが、ほかのお知らせを隠す。
// 水和の後は、保存を読んだ状態だけで描き、要素に`NOTICE_ATTRIBUTE`を付けない。そのため<html>の属性は、後から直さない。
import { CLOSED_STORAGE_KEY } from "./closed-notice-store";
import { type Notice, orderNotices } from "./notice";

const SHOWN_ATTRIBUTE = "data-notice";

// 水和の前だけ、お知らせの要素に`publishedAt`を書く属性。
export const NOTICE_ATTRIBUTE = "data-notice-at";

// 最初の描画より前に動くので、取っ手を使わずに保存を読む。保存は直さず、読めない保存は空とみなす。
// 出す順は、ビルドのときに並べて埋め込む。お知らせが無ければ空文字。
export function noticeMarkScriptOf(notices: readonly Notice[]): string {
  if (notices.length === 0) return "";
  const ordered = orderNotices(notices).map((notice) => [
    notice.publishedAt,
    notice.persistence,
  ]);
  const key = JSON.stringify(CLOSED_STORAGE_KEY);
  return `{const read=(area)=>{try{const ids=JSON.parse(area.getItem(${key}));return Array.isArray(ids)?ids:[]}catch{return[]}};const closed={temporary:read(localStorage),permanent:read(sessionStorage)};const shown=${JSON.stringify(ordered)}.find(([at,persistence])=>!closed[persistence].includes(at));if(shown)document.documentElement.setAttribute(${JSON.stringify(SHOWN_ATTRIBUTE)},shown[0])}`;
}

export function noticeMarkStyleOf(notices: readonly Notice[]): string {
  return notices
    .map(
      ({ publishedAt }) =>
        `html:not([${SHOWN_ATTRIBUTE}="${publishedAt}"]) [${NOTICE_ATTRIBUTE}="${publishedAt}"]{display:none}`,
    )
    .join("");
}
