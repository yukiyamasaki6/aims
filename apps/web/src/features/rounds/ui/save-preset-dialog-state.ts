import type { PresetSavingResult } from "../application/preset-saving";
import {
  type PresetSource,
  type PresetToSave,
  presetToSave,
} from "../domain/preset-save";

// 保存のパネルに出す誤りの種類。saveFailed: 保存できなかった。nameTooLong: 名前が上限を超える。noDistances: 保存する距離が1つもない。
export type PresetDialogError = "saveFailed" | "nameTooLong" | "noDistances";

// プリセット保存のパネルの状態。保存は1件ずつ行い、saving は保存の実行中かを表す。
export type PresetDialogState = {
  open: boolean;
  name: string;
  error: PresetDialogError | null;
  saving: boolean;
};

export const CLOSED_PRESET_DIALOG: PresetDialogState = {
  open: false,
  name: "",
  error: null,
  saving: false,
};

export type PresetSaveStart =
  | { type: "invalid"; state: PresetDialogState }
  | { type: "submit"; state: PresetDialogState; preset: PresetToSave };

// 開くときはラウンド名を名前欄に事前入力し、閉じるときはエラーを破棄する(名前欄は開くたびに上書きされる)。
export function changePresetDialogOpen(
  state: PresetDialogState,
  open: boolean,
  roundName: string,
): PresetDialogState {
  if (open) return { ...state, open: true, name: roundName };
  return { ...state, open: false, error: null };
}

// 名前の規則に反すればエラーを状態に出し、そうでなければ閉じて実行中にした状態と保存する内容を返す。
export function startPresetSave(
  state: PresetDialogState,
  source: PresetSource,
): PresetSaveStart {
  const result = presetToSave(state.name, source);
  if (result.type === "invalid") {
    return { type: "invalid", state: { ...state, error: result.error } };
  }
  return {
    type: "submit",
    state: { ...state, open: false, error: null, saving: true },
    preset: result.preset,
  };
}

// 成功は実行中を解くだけで、パネルの開閉と入力中の名前を変えない。
// 失敗は、パネルを開き(開いていればそのまま)、その保存の名前とエラーを示す。
export function finishPresetSave(
  state: PresetDialogState,
  name: string,
  result: PresetSavingResult,
): PresetDialogState {
  if (result === "saved") return { ...state, saving: false };
  return { open: true, name, error: "saveFailed", saving: false };
}
