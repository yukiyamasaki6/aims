import { describe, expect, it } from "vitest";
import { type PresetSource, presetToSave } from "../domain/preset-save";
import { NAME_MAX_LENGTH } from "../domain/round-constants";
import type { Distance } from "../domain/scorecard-types";
import {
  CLOSED_PRESET_DIALOG,
  changePresetDialogOpen,
  finishPresetSave,
  type PresetDialogState,
  startPresetSave,
} from "./save-preset-dialog-state";

const distanceA: Distance = {
  id: "d-a",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: "face-1",
  is_marked: true,
};

const distanceB: Distance = {
  id: "d-b",
  position_key: "b",
  distance: 30,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: "face-2",
  is_marked: false,
};

const source: PresetSource = {
  format: "field",
  bowType: "barebow",
  distances: [distanceB, distanceA],
};

function openDialog(
  overrides: Partial<PresetDialogState> = {},
): PresetDialogState {
  return {
    open: true,
    name: "午前練習",
    error: null,
    saving: false,
    ...overrides,
  };
}

describe("changePresetDialogOpen", () => {
  describe("開く場合", () => {
    it("ラウンド名を名前欄に事前入力し、実行中は保つ", () => {
      // Given
      const current: PresetDialogState = {
        ...CLOSED_PRESET_DIALOG,
        name: "前の入力",
        saving: true,
      };

      // When
      const state = changePresetDialogOpen(current, true, "午前練習");

      // Then
      expect(state).toEqual({
        open: true,
        name: "午前練習",
        error: null,
        saving: true,
      });
    });
  });

  describe("閉じる場合", () => {
    it("エラーを破棄して閉じる", () => {
      // Given
      const current = openDialog({ name: "練習用", error: "saveFailed" });

      // When
      const state = changePresetDialogOpen(current, false, "午前練習");

      // Then
      expect(state).toEqual({
        open: false,
        name: "練習用",
        error: null,
        saving: false,
      });
    });
  });
});

describe("startPresetSave", () => {
  it("名前と構成が正しければ、押した時点の名前と構成を保存する内容として返し、エラーを消して閉じ、実行中にする", () => {
    // Given
    const current = openDialog({ name: " 練習用 ", error: "saveFailed" });

    // When
    const start = startPresetSave(current, source);

    // Then
    const expected = presetToSave(" 練習用 ", source);
    if (expected.type !== "valid") throw new Error("validではない");
    expect(start).toEqual({
      type: "submit",
      state: { open: false, name: " 練習用 ", error: null, saving: true },
      preset: expected.preset,
    });
  });

  it("名前の長さは上限ちょうどなら保存し、上限を1文字超えると開いたまま名前の長すぎるエラーにする", () => {
    // Given
    const atLimit = openDialog({ name: "あ".repeat(NAME_MAX_LENGTH) });
    const overLimit = openDialog({ name: "あ".repeat(NAME_MAX_LENGTH + 1) });

    // When
    const results = [atLimit, overLimit].map((current) =>
      startPresetSave(current, source),
    );

    // Then
    expect(results[0].type).toBe("submit");
    expect(results[1]).toEqual({
      type: "invalid",
      state: { ...overLimit, error: "nameTooLong" },
    });
  });

  it("距離が1つもなければ、開いたまま距離がないエラーにする", () => {
    // Given
    const current = openDialog();

    // When
    const start = startPresetSave(current, { ...source, distances: [] });

    // Then
    expect(start).toEqual({
      type: "invalid",
      state: { ...current, error: "noDistances" },
    });
  });
});

describe("finishPresetSave", () => {
  it.each([
    ["閉じている", { ...CLOSED_PRESET_DIALOG, name: "前の保存", saving: true }],
    ["開いて入力している", openDialog({ name: "入力中", saving: true })],
  ])("成功した場合は、%s状態の実行中だけを解く", (_, current) => {
    // Given

    // When
    const state = finishPresetSave(current, "保存した名前", "written");

    // Then
    expect(state).toEqual({ ...current, saving: false });
  });

  it.each([
    ["閉じている", { ...CLOSED_PRESET_DIALOG, name: "x", saving: true }],
    ["開いて入力している", openDialog({ name: "入力中", saving: true })],
  ])(
    "%s間に失敗した場合は、その保存の名前とエラーで開き、実行中を解く",
    (_, current) => {
      // Given

      // When
      const state = finishPresetSave(current, "保存した名前", "failed");

      // Then
      expect(state).toEqual({
        open: true,
        name: "保存した名前",
        error: "saveFailed",
        saving: false,
      });
    },
  );
});
