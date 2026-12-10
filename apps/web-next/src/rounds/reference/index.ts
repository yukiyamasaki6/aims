// 的とプリセットの、端末の写しと取得、プリセットの書き込み。的とプリセットの型は`rules`にある。
export type {
  PresetToSave,
  PresetWriteResult,
  Reference,
  ReferenceList,
} from "./reference";
export { createReference } from "./reference";
export { ReferenceProvider, useReference } from "./reference-context";
