// レフトパネルの「チーム」の開閉を、最初の描画から保存のとおりに見せる。
// 静的なHTMLは端末の保存を知らないので、開いた形と閉じた形の両方を描く。<head>のスクリプトが保存を<html>の属性に写し、スタイルが、属性に合わない形を隠す。
// 水和の後は、保存を読んだ状態だけで描き、要素から`SECTION_FORM_ATTRIBUTE`を外す。そのため<html>の属性は、後から直さない。
import { SECTION_STORAGE_KEY } from "./team-section-state";

const CLOSED_ATTRIBUTE = "data-teams-closed";

// 水和の前だけ、開いた形(open)か閉じた形(closed)だけに出す要素に付ける属性。
export const SECTION_FORM_ATTRIBUTE = "data-teams-section-form";

// 最初の描画より前に動くので、取っ手を使わずに保存を読む。保存は直さない。
export const TEAM_SECTION_MARK_SCRIPT = `if(localStorage.getItem(${JSON.stringify(SECTION_STORAGE_KEY)})==="closed")document.documentElement.setAttribute(${JSON.stringify(CLOSED_ATTRIBUTE)},"")`;

export const TEAM_SECTION_MARK_STYLE = `html[${CLOSED_ATTRIBUTE}] [${SECTION_FORM_ATTRIBUTE}="open"],html:not([${CLOSED_ATTRIBUTE}]) [${SECTION_FORM_ATTRIBUTE}="closed"]{display:none}`;
