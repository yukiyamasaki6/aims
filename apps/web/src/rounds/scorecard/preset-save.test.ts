import { describe, expect, it } from "vitest";
import { NAME_MAX_LENGTH } from "../rules";
import {
  CLOSED_PRESET_DIALOG,
  changePresetDialogOpen,
  finishPresetSave,
  generatePresetName,
  type PresetDialogState,
  startPresetSave,
} from "./preset-save";
import { distanceOf } from "./scorecard-test-helpers";

const d70 = distanceOf("d-2", { position_key: "a", distance: 70 });
const d50 = distanceOf("d-1", { position_key: "b", distance: 50 });
const source = { format: "outdoor", bowType: "recurve", distances: [d50, d70] };

function opened(name: string): PresetDialogState {
  return { ...CLOSED_PRESET_DIALOG, open: true, name };
}

describe("generatePresetName", () => {
  it("距離を並び順に「-」で連結し、未設定の距離は「??」とする", () => {
    const unset = distanceOf("d-3", { position_key: "c", distance: null });
    expect(generatePresetName([d50, unset, d70])).toBe("70-50-??");
  });
});

describe("startPresetSave", () => {
  it("名前と構成が正しければ、前後の空白を除いた名前と表示中の構成を保存する内容にし、誤りを消して閉じ、実行中にする", () => {
    const state = { ...opened("  名前  "), error: "saveFailed" as const };

    const result = startPresetSave(state, source);

    expect(result).toEqual({
      type: "submit",
      state: { open: false, name: "  名前  ", error: null, saving: true },
      preset: {
        name: "名前",
        format: "outdoor",
        bowType: "recurve",
        distances: [
          {
            position_key: "a",
            distance: 70,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id: d70.target_face_id,
            is_marked: true,
          },
          {
            position_key: "b",
            distance: 50,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id: d50.target_face_id,
            is_marked: true,
          },
        ],
      },
    });
  });

  it("名前が空白だけなら、距離構成から作った名前にする", () => {
    const result = startPresetSave(opened("   "), source);
    expect(result.type === "submit" && result.preset.name).toBe("70-50");
  });

  it("名前の長さは上限ちょうどなら保存し、上限を1文字超えると開いたまま名前の長すぎる誤りにする", () => {
    const exact = startPresetSave(opened("あ".repeat(NAME_MAX_LENGTH)), source);
    const over = startPresetSave(
      opened(` ${"あ".repeat(NAME_MAX_LENGTH + 1)} `),
      source,
    );

    expect(exact.type).toBe("submit");
    expect(over.type).toBe("invalid");
    expect(over.state).toMatchObject({ open: true, error: "nameTooLong" });
  });

  it("絵文字はDBと同じく1文字と数える", () => {
    const exact = startPresetSave(opened("🏹".repeat(NAME_MAX_LENGTH)), source);
    const over = startPresetSave(
      opened("🏹".repeat(NAME_MAX_LENGTH + 1)),
      source,
    );

    expect(exact.type).toBe("submit");
    expect(over.type).toBe("invalid");
  });

  it("距離が1つもなければ、名前によらず保存しない", () => {
    const result = startPresetSave(opened("名前"), {
      ...source,
      distances: [],
    });
    expect(result.type).toBe("invalid");
    expect(result.state.error).toBe("noDistances");
  });

  it("同じ位置キーの距離は(位置キー、ID)の順に並べ、連番の一意なキーを振り直し、元の配列の順を変えない", () => {
    const b = distanceOf("d-b", { position_key: "a", distance: 30 });
    const a = distanceOf("d-a", { position_key: "a", distance: 90 });
    const distances = [b, a];

    const result = startPresetSave(opened("名前"), { ...source, distances });

    expect(
      result.type === "submit" &&
        result.preset.distances.map((d) => [d.position_key, d.distance]),
    ).toEqual([
      ["a", 90],
      ["b", 30],
    ]);
    expect(distances).toEqual([b, a]);
  });
});

describe("changePresetDialogOpen", () => {
  it("開くときはラウンド名を名前欄に入れ、実行中は保つ", () => {
    const state = { ...CLOSED_PRESET_DIALOG, name: "前の名前", saving: true };
    expect(changePresetDialogOpen(state, true, "ラウンド名")).toEqual({
      open: true,
      name: "ラウンド名",
      error: null,
      saving: true,
    });
  });

  it("閉じるときは誤りを捨てる", () => {
    const state = { ...opened("名前"), error: "nameTooLong" as const };
    expect(changePresetDialogOpen(state, false, "ラウンド名")).toEqual({
      open: false,
      name: "名前",
      error: null,
      saving: false,
    });
  });
});

describe("finishPresetSave", () => {
  it("成功は実行中を解くだけで、開閉と入力中の名前を変えない", () => {
    const state = { ...opened("次の名前"), saving: true };
    expect(
      finishPresetSave(state, "保存した名前", { status: "ok", data: null }),
    ).toEqual({ ...state, saving: false });
  });

  it.each(["offline", "error"] as const)(
    "失敗(%s)は、パネルを開き、その保存の名前と保存できなかった旨を示す",
    (status) => {
      const state = { ...CLOSED_PRESET_DIALOG, name: "次の名前", saving: true };
      expect(finishPresetSave(state, "保存した名前", { status })).toEqual({
        open: true,
        name: "保存した名前",
        error: "saveFailed",
        saving: false,
      });
    },
  );
});
