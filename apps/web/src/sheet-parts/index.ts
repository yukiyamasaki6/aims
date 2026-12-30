// 写真の認識に使う部品の、端末への取得と配信。取得と版の切り替えの規則を隠す。
// Service Workerの入口は、`createBrowserPartsCache`で取得と配信を作る。画面は、使える版の読み取りと、取得の要求を使う。
export {
  createBrowserPartsCache,
  PREPARE_MESSAGE,
  readPartsManifest,
  requestPartsPreparation,
} from "./browser-parts";
export { LATEST_PATH, PARTS_BASE } from "./parts-cache";
