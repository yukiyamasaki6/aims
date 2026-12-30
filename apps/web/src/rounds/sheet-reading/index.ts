// スコアシートの写真からラウンドを記録する。画像の認識(補正、モデル、矢の読み)と、部品の版の出所を隠す。
// 開始の画面は`SheetReadingAction`を置く。生成関数は、ブラウザの実装(`createBrowserSheetReading`)を親が組み立てる。
export { createBrowserSheetReading } from "./browser-sheet-reading";
export type { SheetReading } from "./sheet-reading";
export { SheetReadingAction } from "./sheet-reading-action";
export { SheetReadingProvider } from "./sheet-reading-context";
