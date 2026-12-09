import { describe, expect, it, vi } from "vitest";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { FETCH_TIMEOUT_MS } from "@/shared/fetching/time-limit";
import type { PresetToSave } from "../domain/preset-save";
import type { WriteResult } from "../domain/write-result";
import type { PresetCommands } from "./preset-commands";
import { createPresetWriting, type PresetWriting } from "./preset-writing";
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
  ],
};

// 書き込みと取得の順序を、1つの列に積んで観測する。`write`を渡さなければ書き込みは成功する。取得は終わらない(待たずに返すことを確かめるため)。
function setup(write: () => Promise<WriteResult> = async () => "written") {
  const calls: string[] = [];
  const written = async () => {
    calls.push("write");
    return write();
  };
  const commands = {
    savePreset: vi.fn<PresetCommands["savePreset"]>(written),
    deletePreset: vi.fn<PresetCommands["deletePreset"]>(written),
  };
  const fetchPresets = vi.fn(() => {
    calls.push("fetch");
    return new Promise<never>(() => {});
  });
  const clock = createManualClock();
  const writing = createPresetWriting({
    clock,
    commands,
    fetching: { fetchPresets } as unknown as Pick<
      RoundFetching,
      "fetchPresets"
    >,
  });
  return { writing, commands, fetchPresets, calls, clock };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const WRITES = [
  ["保存", (w: PresetWriting) => w.savePreset(preset)],
  ["削除", (w: PresetWriting) => w.deletePreset("preset-1")],
] as const;

describe("createPresetWriting", () => {
  it("保存は表示中の構成を、削除はそのIDを、書き込みへ1回だけ渡す", async () => {
    // Given
    const { writing, commands } = setup();

    // When
    await writing.savePreset(preset);
    await writing.deletePreset("preset-1");

    // Then
    expect(commands.savePreset).toHaveBeenCalledExactlyOnceWith(preset);
    expect(commands.deletePreset).toHaveBeenCalledExactlyOnceWith("preset-1");
  });

  it.each(WRITES)(
    "%sの書き込みが成功すると、書き込みの後に一覧の取得し直しを始め、その完了を待たずにwrittenを返す",
    async (_label, run) => {
      // Given
      const { writing, calls } = setup();

      // When
      const result = await run(writing);

      // Then
      expect(result).toBe("written");
      expect(calls).toEqual(["write", "fetch"]);
    },
  );

  it.each(WRITES)(
    "%sの書き込みが失敗すると、failedを返し、取得し直さない",
    async (_label, run) => {
      // Given
      const { writing, fetchPresets } = setup(async () => "failed");

      // When
      const result = await run(writing);

      // Then
      expect(result).toBe("failed");
      expect(fetchPresets).not.toHaveBeenCalled();
    },
  );

  describe("上限(FETCH_TIMEOUT_MS)までに終わらない場合", () => {
    it("上限は10秒で、9,999msでは打ち切らず、10,000msで打ち切ってfailedを返す", async () => {
      // Given
      const { writing, clock } = setup(() => new Promise(() => {}));
      let settled = false;
      const saved = writing.savePreset(preset).finally(() => {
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

    it.each(WRITES)(
      "上限を超えた後に%sの書き込みが成功すると、一覧の取得し直しを始める",
      async (_label, run) => {
        // Given
        const pending = Promise.withResolvers<WriteResult>();
        const { writing, fetchPresets, clock } = setup(() => pending.promise);
        const result = run(writing);
        await clock.advanceAsync(FETCH_TIMEOUT_MS);

        // When
        pending.resolve("written");
        await flush();

        // Then
        expect(await result).toBe("failed");
        expect(fetchPresets).toHaveBeenCalledTimes(1);
      },
    );
  });
});
