import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { FETCH_TIMEOUT_MS } from "@/shared/fetching/time-limit";
import type { PresetToSave } from "../domain/preset-save";
import type { WriteResult } from "../domain/write-result";
import type { PresetCommands } from "./preset-commands";
import { createPresetSaving } from "./preset-saving";
import type { RoundFetching } from "./round-fetching";

const preset: PresetToSave = {
  name: "練習用",
  format: "outdoor",
  bowType: "recurve",
  distances: [
    {
      position_key: "a",
      distance: 70,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      is_marked: true,
    },
    {
      position_key: "b",
      distance: 50,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: "face-1",
      is_marked: true,
    },
  ],
};

// 呼び出しの順序を、1つの列に積んで観測する。
function setup(
  options: {
    writeResult?: WriteResult;
    write?: () => Promise<WriteResult>;
    fetchPresets?: () => Promise<unknown>;
  } = {},
) {
  const calls: string[] = [];
  const savePreset = vi.fn<PresetCommands["savePreset"]>(async () => {
    calls.push("write");
    return options.write ? options.write() : (options.writeResult ?? "written");
  });
  const fetchPresets = vi.fn(async () => {
    calls.push("fetch");
    return options.fetchPresets?.();
  });
  const clock = createManualClock();
  const saving = createPresetSaving({
    clock,
    commands: { savePreset },
    fetching: { fetchPresets } as unknown as Pick<
      RoundFetching,
      "fetchPresets"
    >,
  });
  return { saving, savePreset, fetchPresets, calls, clock };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createPresetSaving", () => {
  describe("保存できる場合", () => {
    it("書き込みが成功すると、書き込みの後に保存済みの背景の再取得を始め、savedを返す", async () => {
      // Given
      const { saving, savePreset, calls } = setup();

      // When
      const result = await saving.savePreset(preset);

      // Then
      expect(result).toBe("saved");
      expect(savePreset).toHaveBeenCalledExactlyOnceWith(preset);
      expect(calls).toEqual(["write", "fetch"]);
    });

    it("再取得の完了を待たずに、savedを返す", async () => {
      // Given
      const { saving } = setup({ fetchPresets: () => new Promise(() => {}) });

      // When
      const result = await saving.savePreset(preset);

      // Then
      expect(result).toBe("saved");
    });
  });

  describe("上限(FETCH_TIMEOUT_MS)までに終わらない場合", () => {
    it("上限は10秒で、9,999msでは打ち切らず、10,000msで打ち切ってfailedを返す", async () => {
      // Given
      const { saving, clock } = setup({ write: () => new Promise(() => {}) });
      let settled = false;
      const saved = saving.savePreset(preset).finally(() => {
        settled = true;
      });

      // When
      await clock.advanceAsync(9_999);
      const beforeLimit = settled;
      await clock.advanceAsync(1);

      // Then
      expect(beforeLimit).toBe(false);
      expect(await saved).toBe("failed");
    });

    it("上限を超えた後に書き込みが成功すると、保存済みの背景の再取得を始める", async () => {
      // Given
      const writing = Promise.withResolvers<WriteResult>();
      const { saving, fetchPresets, clock } = setup({
        write: () => writing.promise,
      });
      const saved = saving.savePreset(preset);
      await clock.advanceAsync(FETCH_TIMEOUT_MS);

      // When
      writing.resolve("written");
      await flush();

      // Then
      expect(await saved).toBe("failed");
      expect(fetchPresets).toHaveBeenCalledTimes(1);
    });
  });

  describe("書き込みが失敗した場合", () => {
    it("failedを返し、再取得しない", async () => {
      // Given
      const { saving, fetchPresets } = setup({ writeResult: "failed" });

      // When
      const result = await saving.savePreset(preset);

      // Then
      expect(result).toBe("failed");
      expect(fetchPresets).not.toHaveBeenCalled();
    });
  });
});
