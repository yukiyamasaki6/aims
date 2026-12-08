import type { Clock } from "@/lib/clock/contract/clock";
import { FETCH_TIMEOUT_MS } from "../domain/fetch-wait";
import type { PresetToSave } from "../domain/preset-save";
import type { PresetCommands } from "./preset-commands";
import type { RoundFetching } from "./round-fetching";
import { TIMED_OUT, withinTime } from "./time-limit";

// saved: 保存した。failed: 保存できなかった(届かなかった、拒否された、時間切れ)。
export type PresetSavingResult = "saved" | "failed";

export type PresetSaving = {
  savePreset(preset: PresetToSave): Promise<PresetSavingResult>;
};

// 現在の構成をプリセットとして保存する。成功したら保存済みの背景を取り直す。
// 書き込みの結果をFETCH_TIMEOUT_MSで打ち切り、超えたら失敗にする。打ち切った後に書き込みが成立したときも、背景の取り直しは行う。
// 例外: 通信と拒否は結果で返す。接続を得られない設定の誤りのときは投げる(想定外)。
export function createPresetSaving(deps: {
  commands: Pick<PresetCommands, "savePreset">;
  fetching: Pick<RoundFetching, "fetchPresets">;
  clock: Clock;
}): PresetSaving {
  const { commands, fetching, clock } = deps;

  async function save(preset: PresetToSave): Promise<PresetSavingResult> {
    if ((await commands.savePreset(preset)) !== "written") return "failed";
    // 保存済みのプリセットを背景で更新する(結果は使わない)。
    void fetching.fetchPresets();
    return "saved";
  }

  return {
    async savePreset(preset) {
      const outcome = await withinTime(clock, save(preset), FETCH_TIMEOUT_MS);
      return outcome === TIMED_OUT ? "failed" : outcome;
    },
  };
}
