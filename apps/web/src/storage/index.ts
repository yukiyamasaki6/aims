export type { DeviceStorage } from "./browser-storage";
export { createStorage } from "./browser-storage";
export type { IndexedDbName, ReferenceKind } from "./registry";
export { referenceName, sheetOriginsName } from "./registry";
export type {
  ShapeHistory,
  ShapeRule,
  ShapeStep,
  ValueShapeHistory,
} from "./shape-history";
export {
  currentVersion,
  stepsAfter,
  versionedValueOf,
} from "./shape-history";
