import { describe, expect, it } from "vitest";
import type { Preset, Presets } from "../rules";
import { presetListOf } from "./preset-list";

function preset(id: string): Preset {
  return {
    id,
    name: id,
    format: "outdoor",
    bow_type: "recurve",
    preset_distances: [],
  };
}

const fetchedPresets: Presets = {
  personal: [preset("mine-1"), preset("mine-2")],
  global: [preset("official-1")],
};
const savedPresets: Presets = {
  personal: [preset("saved-mine")],
  global: [preset("saved-official")],
};

describe("presetListOf", () => {
  describe("取得できたとき", () => {
    it("写しがあっても、取得の結果の個人と公式をそのまま返し、選んでいなければselectedはnull", () => {
      // Given
      // When
      const list = presetListOf(
        { status: "ok", data: fetchedPresets },
        savedPresets,
        [],
        null,
      );

      // Then
      expect(list).toEqual({
        status: "ok",
        personal: fetchedPresets.personal,
        global: fetchedPresets.global,
        selected: null,
      });
    });

    it("この画面で削除した個人プリセットを除き、公式は除かない", () => {
      // Given
      // When
      const list = presetListOf(
        { status: "ok", data: fetchedPresets },
        null,
        ["mine-1", "official-1"],
        null,
      );

      // Then
      expect(list.status === "ok" && list.personal.map((p) => p.id)).toEqual([
        "mine-2",
      ]);
      expect(list.status === "ok" && list.global.map((p) => p.id)).toEqual([
        "official-1",
      ]);
    });

    it("選んでいるIDのプリセットを、個人と公式のどちらからも返す", () => {
      // Given
      const ok = { status: "ok", data: fetchedPresets } as const;

      // When
      const personal = presetListOf(ok, null, [], "mine-2");
      const official = presetListOf(ok, null, [], "official-1");

      // Then
      expect(personal.selected?.id).toBe("mine-2");
      expect(official.selected?.id).toBe("official-1");
    });

    it("選んでいるIDが一覧に無いか、この画面で削除したものなら、selectedはnull", () => {
      // Given
      const ok = { status: "ok", data: fetchedPresets } as const;

      // When
      const unknown = presetListOf(ok, null, [], "unknown");
      const removed = presetListOf(ok, null, ["mine-1"], "mine-1");

      // Then
      expect(unknown.selected).toBeNull();
      expect(removed.selected).toBeNull();
    });
  });

  describe("取得できていないとき", () => {
    it.each(["loading", "offline", "error"] as const)(
      "%sで写しがあれば、写しを一覧として返す",
      (status) => {
        // Given
        // When
        const list = presetListOf({ status }, savedPresets, [], "saved-mine");

        // Then
        expect(list).toEqual({
          status: "ok",
          personal: savedPresets.personal,
          global: savedPresets.global,
          selected: savedPresets.personal[0],
        });
      },
    );

    it.each(["loading", "offline", "error"] as const)(
      "%sで写しが無ければ、取得の状態を返し、selectedはnull",
      (status) => {
        // Given
        // When
        const list = presetListOf({ status }, null, [], "mine-1");

        // Then
        expect(list).toEqual({ status, selected: null });
      },
    );
  });
});
