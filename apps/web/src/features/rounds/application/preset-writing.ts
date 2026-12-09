import type { Clock } from "@/lib/clock/contract/clock";
import {
  FETCH_TIMEOUT_MS,
  TIMED_OUT,
  withinTime,
} from "@/shared/fetching/time-limit";
import type { PresetToSave } from "../domain/preset-save";
import type { WriteResult } from "../domain/write-result";
import type { PresetCommands } from "./preset-commands";
import type { RoundFetching } from "./round-fetching";

export type PresetWriting = {
  // 現在の構成をプリセットとして保存する。
  savePreset(preset: PresetToSave): Promise<WriteResult>;
  // 確認の後に呼ぶ個人プリセットの削除。
  deletePreset(presetId: string): Promise<WriteResult>;
};

// プリセットの保存と削除。書き込みに成功したら、保存済みのプリセットを背景で取り直す(画面を離れていても行う。結果は使わない)。
// 書き込みの結果をFETCH_TIMEOUT_MSで打ち切り、超えたら失敗にする。打ち切った後に書き込みが成立したときも、取り直しは行う。
// 例外: 通信と拒否は結果で返す。接続を得られない設定の誤りのときは投げる(想定外)。
export function createPresetWriting(deps: {
  commands: PresetCommands;
  fetching: Pick<RoundFetching, "fetchPresets">;
  clock: Clock;
}): PresetWriting {
  const { commands, fetching, clock } = deps;

  async function refreshAfter(
    writing: Promise<WriteResult>,
  ): Promise<WriteResult> {
    const result = await writing;
    if (result === "written") void fetching.fetchPresets();
    return result;
  }

  async function write(writing: Promise<WriteResult>): Promise<WriteResult> {
    const outcome = await withinTime(
      clock,
      refreshAfter(writing),
      FETCH_TIMEOUT_MS,
    );
    return outcome === TIMED_OUT ? "failed" : outcome;
  }

  return {
    savePreset: (preset) => write(commands.savePreset(preset)),
    deletePreset: (presetId) => write(commands.deletePreset(presetId)),
  };
}
