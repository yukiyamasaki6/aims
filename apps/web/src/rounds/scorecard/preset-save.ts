// プリセットとして保存するダイアログの判断。保存する内容(名前の付け方と、距離の並びの振り直し)と、ダイアログの状態を持つ。
import type { PresetToSave, PresetWriteResult } from "../reference";
import {
  compareDistancePosition,
  type Distance,
  NAME_MAX_LENGTH,
  nextPositionKey,
} from "../rules";

// 保存のパネルに出す誤りの種類。saveFailed: 保存できなかった。nameTooLong: 名前が上限を超える。noDistances: 保存する距離が1つもない(画面が示し、保存を押せなくする)。
type PresetDialogError = "saveFailed" | "nameTooLong" | "noDistances";

// プリセットとして保存する内容の元になる、画面に表示中のラウンドの構成。
type PresetSource = {
  format: string;
  bowType: string;
  distances: readonly Distance[];
};

// 名前欄が空のときに使う名前(名前欄の候補の表示にも使う)。距離(m)を並び順に「-」でつなぎ、未設定の距離は「??」とする。
export function generatePresetName(distances: readonly Distance[]): string {
  return [...distances]
    .sort(compareDistancePosition)
    .map((d) => (d.distance !== null ? `${d.distance}` : "??"))
    .join("-");
}

// 同じ位置キーの距離の並びはIDで決まり、プリセットではIDが変わるため、並びを確定してから位置キーを連番で振り直す。
function presetDistances(
  distances: readonly Distance[],
): PresetToSave["distances"] {
  let key: string | null = null;
  return [...distances].sort(compareDistancePosition).map((d) => {
    key = key === null ? "a" : nextPositionKey(key);
    return {
      position_key: key,
      distance: d.distance,
      total_ends: d.total_ends,
      arrows_per_end: d.arrows_per_end,
      target_face_id: d.target_face_id,
      is_marked: d.is_marked,
    };
  });
}

// 名前は前後の空白を除き、空なら距離構成から作った名前にする。
// 文字数はデータベースの`char_length`と同じく、コードポイントで数える(UTF-16の単位で数えると絵文字が2文字になる)。
// 画面に表示中の内容をそのまま保存する。未送信の変更があっても、その送信を待たない。
function presetToSave(
  name: string,
  source: PresetSource,
):
  | { type: "valid"; preset: PresetToSave }
  | { type: "invalid"; error: "nameTooLong" } {
  const trimmed = name.trim();
  const resolved =
    trimmed !== "" ? trimmed : generatePresetName(source.distances);
  if ([...resolved].length > NAME_MAX_LENGTH) {
    return { type: "invalid", error: "nameTooLong" };
  }
  return {
    type: "valid",
    preset: {
      name: resolved,
      format: source.format,
      bowType: source.bowType,
      distances: presetDistances(source.distances),
    },
  };
}

// 保存のパネルの状態。保存は1件ずつ行い、`saving`は保存の実行中かを表す。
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

// 開くときはラウンド名を名前欄に入れ、閉じるときは誤りを捨てる。保存の間は、失敗したときに示す名前なので、開いても上書きしない。
export function changePresetDialogOpen(
  state: PresetDialogState,
  open: boolean,
  roundName: string,
): PresetDialogState {
  if (open) {
    return { ...state, open, name: state.saving ? state.name : roundName };
  }
  return { ...state, open: false, error: null };
}

// 名前の規則に反すれば誤りを出し、そうでなければ閉じて実行中にした状態と、保存する内容を返す。
export function startPresetSave(
  state: PresetDialogState,
  source: PresetSource,
):
  | { type: "invalid"; state: PresetDialogState }
  | { type: "submit"; state: PresetDialogState; preset: PresetToSave } {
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
// 失敗(オフライン、時間切れ、拒否を区別しない)は、名前を変えずにパネルを開き、誤りを示す。
export function finishPresetSave(
  state: PresetDialogState,
  result: PresetWriteResult,
): PresetDialogState {
  if (result.status === "ok") return { ...state, saving: false };
  return { ...state, open: true, error: "saveFailed", saving: false };
}
