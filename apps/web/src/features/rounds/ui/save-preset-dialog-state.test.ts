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
    unshown: [],
    ...overrides,
  };
}

describe("changePresetDialogOpen", () => {
  describe("開く場合", () => {
    it("ラウンド名を名前欄に事前入力し、示していない失敗は保つ", () => {
      // Given
      const current: PresetDialogState = {
        ...CLOSED_PRESET_DIALOG,
        name: "前の入力",
        unshown: [{ name: "前の保存", error: "saveFailed" }],
      };

      // When
      const state = changePresetDialogOpen(current, true, "午前練習");

      // Then
      expect(state).toEqual({
        open: true,
        name: "午前練習",
        error: null,
        unshown: [{ name: "前の保存", error: "saveFailed" }],
      });
    });
  });

  describe("閉じる場合", () => {
    it("示していない失敗がなければ、エラーを破棄して閉じる", () => {
      // Given
      const current = openDialog({ name: "練習用", error: "saveFailed" });

      // When
      const state = changePresetDialogOpen(current, false, "午前練習");

      // Then
      expect(state).toEqual({
        open: false,
        name: "練習用",
        error: null,
        unshown: [],
      });
    });

    it("示していない失敗があれば、いちばん古い失敗の名前とエラーで開き直し、残りを保つ", () => {
      // Given
      const current = openDialog({
        name: "入力中",
        error: "nameTooLong",
        unshown: [
          { name: "1回目", error: "unauthenticated" },
          { name: "2回目", error: "saveFailed" },
        ],
      });

      // When
      const state = changePresetDialogOpen(current, false, "午前練習");

      // Then
      expect(state).toEqual({
        open: true,
        name: "1回目",
        error: "unauthenticated",
        unshown: [{ name: "2回目", error: "saveFailed" }],
      });
    });
  });
});

describe("startPresetSave", () => {
  it("名前と構成が正しければ、押した時点の名前と構成を保存する内容として返し、エラーを消して閉じる", () => {
    // Given
    const current = openDialog({ name: " 練習用 ", error: "saveFailed" });

    // When
    const start = startPresetSave(current, source);

    // Then
    const expected = presetToSave(" 練習用 ", source);
    if (expected.type !== "valid") throw new Error("validではない");
    expect(start).toEqual({
      type: "submit",
      state: { open: false, name: " 練習用 ", error: null, unshown: [] },
      preset: expected.preset,
    });
  });

  it("示していない失敗があれば、閉じる代わりにいちばん古い失敗で開き直す", () => {
    // Given
    const current = openDialog({
      name: "2回目",
      unshown: [{ name: "1回目", error: "saveFailed" }],
    });

    // When
    const start = startPresetSave(current, source);

    // Then
    expect(start.type).toBe("submit");
    expect(start.state).toEqual({
      open: true,
      name: "1回目",
      error: "saveFailed",
      unshown: [],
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
    ["閉じている", { ...CLOSED_PRESET_DIALOG, name: "前の保存" }],
    ["開いて入力している", openDialog({ name: "入力中" })],
  ])("成功した場合は、%s状態を変えない", (_, current) => {
    // Given

    // When
    const state = finishPresetSave(current, "保存した名前", {
      status: "saved",
    });

    // Then
    expect(state).toBe(current);
  });

  it("閉じている間に失敗した場合は、その保存の名前とエラーで開く", () => {
    // Given
    const current: PresetDialogState = { ...CLOSED_PRESET_DIALOG, name: "x" };

    // When
    const state = finishPresetSave(current, "保存した名前", {
      status: "failed",
      error: "saveFailed",
    });

    // Then
    expect(state).toEqual({
      open: true,
      name: "保存した名前",
      error: "saveFailed",
      unshown: [],
    });
  });

  it("開いている間に2件失敗した場合は、入力中の名前と表示を変えず、届いた順に示していない失敗として積む", () => {
    // Given
    const first = finishPresetSave(openDialog({ name: "入力中" }), "1回目", {
      status: "failed",
      error: "unauthenticated",
    });

    // When
    const state = finishPresetSave(first, "2回目", {
      status: "failed",
      error: "saveFailed",
    });

    // Then
    expect(state).toEqual({
      open: true,
      name: "入力中",
      error: null,
      unshown: [
        { name: "1回目", error: "unauthenticated" },
        { name: "2回目", error: "saveFailed" },
      ],
    });
  });
});
