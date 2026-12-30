// スコアシートの写真からラウンドを記録する。画像の認識(補正、モデル、後段の読み)と、部品の版の出所を隠す。
// 開始の画面は`SheetReadingAction`を置き、開始の手続きは読みの結果(`SheetRead`)からラウンドの内容を作る。生成関数は、ブラウザの実装(`createBrowserSheetReading`)を親が組み立てる。
export { createBrowserSheetReading } from "./browser-sheet-reading";
export type { SheetReading } from "./sheet-reading";
export { useSheetReadingAction } from "./sheet-reading-action";
export { SheetReadingProvider } from "./sheet-reading-context";
export { type SheetRead, sheetRoundOf } from "./sheet-round";
