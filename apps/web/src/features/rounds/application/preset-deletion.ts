import type { Clock } from "@/lib/clock/contract/clock";
import { FETCH_TIMEOUT_MS } from "../domain/fetch-wait";
import { type Presets, withoutPreset } from "../domain/preset";
import type { PresetCommands } from "./preset-commands";
import type { ReferenceSnapshots } from "./reference-snapshots";
import { TIMED_OUT, withinTime } from "./time-limit";

// deleted: 削除した。failed: 削除できなかった(届かなかった、拒否された、時間切れ)。
type PresetDeletionResult = "deleted" | "failed";

export type PresetDeletion = {
  deletePreset(presetId: string): Promise<PresetDeletionResult>;
};

// 確認の後に呼ぶ個人プリセットの削除。書き込みに成功したら、保存済みからも除く(画面を離れていても完了する)。
// 書き込みの結果をFETCH_TIMEOUT_MSで打ち切り、超えたら失敗にする。打ち切った後に書き込みが成立したときも、保存済みから除く。
export function createPresetDeletion(deps: {
  commands: Pick<PresetCommands, "deletePreset">;
  snapshots: ReferenceSnapshots;
  clock: Clock;
}): PresetDeletion {
  const { commands, snapshots, clock } = deps;

  async function remove(presetId: string): Promise<PresetDeletionResult> {
    if ((await commands.deletePreset(presetId)) !== "written") return "failed";
    snapshots.update<Presets>("presets", (presets) =>
      withoutPreset(presets, presetId),
    );
    return "deleted";
  }

  return {
    async deletePreset(presetId) {
      const outcome = await withinTime(
        clock,
        remove(presetId),
        FETCH_TIMEOUT_MS,
      );
      return outcome === TIMED_OUT ? "failed" : outcome;
    },
  };
}
