import type { PresetSavingResult } from "../application/preset-saving";
import {
  type PresetSource,
  type PresetToSave,
  presetToSave,
} from "../domain/preset-save";
import type { PresetSaveFailure } from "../domain/write-result";

// 保存のパネルに出す誤りの種類。nameTooLong: 名前が上限を超える。noDistances: 保存する距離が1つもない。それ以外は、保存の失敗の種類。
export type PresetDialogError =
  | PresetSaveFailure
  | "nameTooLong"
  | "noDistances";

// 保存に失敗し、まだ示していないもの。nameは、その保存を始めたときの名前欄の値。
type UnshownFailure = { name: string; error: PresetSaveFailure };

// プリセット保存のパネルの状態。保存は何件でも同時に走るため、実行中かは持たない。
export type PresetDialogState = {
  open: boolean;
  name: string;
  error: PresetDialogError | null;
  // 開いている間に届いた失敗。閉じるときに、古いものから1件ずつ示す。
  unshown: UnshownFailure[];
};

export const CLOSED_PRESET_DIALOG: PresetDialogState = {
  open: false,
  name: "",
  error: null,
  unshown: [],
};

export type PresetSaveStart =
  | { type: "invalid"; state: PresetDialogState }
  | { type: "submit"; state: PresetDialogState; preset: PresetToSave };

// 閉じた状態に、示していない失敗があれば、いちばん古いものの名前とエラーで開く。
function showUnshownFailure(state: PresetDialogState): PresetDialogState {
  const [first, ...rest] = state.unshown;
  if (state.open || !first) return state;
  return {
    open: true,
    name: first.name,
    error: first.error,
    unshown: rest,
  };
}

function closePresetDialog(state: PresetDialogState): PresetDialogState {
  return showUnshownFailure({ ...state, open: false, error: null });
}

// 開くときはラウンド名を名前欄に事前入力し、閉じるときはエラーを破棄する(名前欄は開くたびに上書きされる)。
export function changePresetDialogOpen(
  state: PresetDialogState,
  open: boolean,
  roundName: string,
): PresetDialogState {
  if (open) return { ...state, open: true, name: roundName };
  return closePresetDialog(state);
}

// 名前の規則に反すればエラーを状態に出し、そうでなければ閉じた状態と保存する内容を返す。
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
    state: closePresetDialog(state),
    preset: result.preset,
  };
}

// 成功は状態を変えない(開いているパネルと入力中の名前は、その保存のものではない)。
// 失敗は、閉じていればその保存の名前とエラーで開き、開いていれば入力中の内容を変えずに、閉じるときまで保つ。
export function finishPresetSave(
  state: PresetDialogState,
  name: string,
  result: PresetSavingResult,
): PresetDialogState {
  if (result.status !== "failed") return state;
  const unshown = [...state.unshown, { name, error: result.error }];
  return showUnshownFailure({ ...state, unshown });
}
