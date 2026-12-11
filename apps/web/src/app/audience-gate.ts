import { SIGNED_IN_ATTRIBUTE } from "@/session";

// 描く前の判定。画面を見せてよい利用者(経路の規則の`audienceOf`)と、端末にサインインしていた利用者がいるか(端末の識別情報)を比べ、見せてはいけない画面を描かない。
// 文書の読み込みでは、<head>のスクリプト(`SIGNED_IN_MARK_SCRIPT`)が最初の描画より前に<html>へ印を付け、このスタイルが、入口が画面の全体を包む要素を隠す。
// アプリの中の移動では、入口が描いた後・描画の前に印を付け直す。どちらでも、隠した画面からの移動は入口が行う。

// 画面を見せてよい利用者を書く属性。入口が、画面の全体を包む要素に付ける。
export const AUDIENCE_ATTRIBUTE = "data-audience";

// ルートレイアウトが<head>に置く。
export const AUDIENCE_GATE_STYLE = `html:not([${SIGNED_IN_ATTRIBUTE}]) [${AUDIENCE_ATTRIBUTE}="signed-in"],html[${SIGNED_IN_ATTRIBUTE}] [${AUDIENCE_ATTRIBUTE}="signed-out"]{display:none}`;
