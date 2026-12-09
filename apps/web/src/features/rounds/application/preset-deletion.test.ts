import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { FETCH_TIMEOUT_MS } from "@/shared/fetching/time-limit";
import type { Preset, Presets } from "../domain/preset";
import type { WriteResult } from "../domain/write-result";
import type { PresetCommands } from "./preset-commands";
import { createPresetDeletion } from "./preset-deletion";
import type { ReferenceSnapshots } from "./reference-snapshots";

function preset(id: string): Preset {
  return {
    id,
    name: id,
    format: "outdoor",
    bow_type: "recurve",
    preset_distances: [],
  };
}

const initialPresets: Presets = {
  personal: [preset("preset-1"), preset("preset-2")],
  global: [preset("official")],
};

// 保存済みは端末の境界のため、更新の関数を実際に適用するメモリで模す。
function setup(
  options: {
    deleteResult?: WriteResult;
    deleting?: () => Promise<WriteResult>;
  } = {},
) {
  const deletePreset = vi.fn<PresetCommands["deletePreset"]>(async () =>
    options.deleting ? options.deleting() : (options.deleteResult ?? "written"),
  );
  const saved: { presets: Presets } = { presets: initialPresets };
  const update = vi.fn((kind: string, change: (data: Presets) => Presets) => {
    if (kind === "presets") saved.presets = change(saved.presets);
  });
  const snapshots = {
    load: () => null,
    save: () => {},
    update,
  } as unknown as ReferenceSnapshots;
  const clock = createManualClock();
  const deletion = createPresetDeletion({
    clock,
    commands: { deletePreset },
    snapshots,
  });
  return { deletion, deletePreset, update, saved, clock };
}

describe("createPresetDeletion", () => {
  describe("削除できる場合", () => {
    it("削除が成功すると、deletedを返し、保存済みのプリセットから個人のそのIDを除き公式は残す", async () => {
      // Given
      const { deletion, deletePreset, update, saved } = setup();

      // When
      const result = await deletion.deletePreset("preset-1");

      // Then
      expect(result).toBe("deleted");
      expect(deletePreset).toHaveBeenCalledWith("preset-1");
      expect(update).toHaveBeenCalledWith("presets", expect.any(Function));
      expect(saved.presets).toEqual({
        personal: [preset("preset-2")],
        global: [preset("official")],
      });
    });
  });

  describe("上限(FETCH_TIMEOUT_MS)までに終わらない場合", () => {
    const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    it("上限は10秒で、9,999msでは打ち切らず、10,000msで打ち切ってfailedを返し、保存済みは変えない", async () => {
      // Given
      const { deletion, update, clock } = setup({
        deleting: () => new Promise<WriteResult>(() => {}),
      });
      let settled = false;
      const deleted = deletion.deletePreset("preset-1").finally(() => {
        settled = true;
      });

      // When
      await clock.advanceAsync(9_999);
      const beforeLimit = settled;
      await clock.advanceAsync(1);

      // Then
      expect(beforeLimit).toBe(false);
      expect(await deleted).toBe("failed");
      expect(update).not.toHaveBeenCalled();
    });

    it("上限を超えた後に書き込みが成功すると、保存済みから除く", async () => {
      // Given
      const writing = Promise.withResolvers<WriteResult>();
      const { deletion, saved, clock } = setup({
        deleting: () => writing.promise,
      });
      const deleted = deletion.deletePreset("preset-1");
      await clock.advanceAsync(FETCH_TIMEOUT_MS);

      // When
      writing.resolve("written");
      await flush();

      // Then
      expect(await deleted).toBe("failed");
      expect(saved.presets.personal).toEqual([preset("preset-2")]);
    });
  });

  describe("削除できない場合", () => {
    it("削除が失敗したとき、failedを返し、保存済みは変えない", async () => {
      // Given
      const { deletion, update, saved } = setup({ deleteResult: "failed" });

      // When
      const result = await deletion.deletePreset("preset-1");

      // Then
      expect(result).toBe("failed");
      expect(update).not.toHaveBeenCalled();
      expect(saved.presets).toBe(initialPresets);
    });
  });
});
