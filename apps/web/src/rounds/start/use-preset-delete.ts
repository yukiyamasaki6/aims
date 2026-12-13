"use client";

import { useState } from "react";
import { useOperation } from "@/ui";
import { useReference } from "../reference";
import type { Preset } from "../rules";

// 個人プリセットの削除。確認中のプリセット、この画面で削除したID、削除の実行中と失敗を持つ。
// 削除は、結果が出るまで確認を閉じない。届かなかった・オフライン・拒否は失敗として確認に示し、再試行できる。
export function usePresetDelete() {
  const reference = useReference();
  // 削除したプリセットは、表示中の一覧から除く(写しの取り直しは、書き込みの持ち主が背景で行う)。
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [target, setTarget] = useState<Preset | null>(null);
  const deletion = useOperation<true, true>();

  // 確認の対象を変える。閉じる(null)ときも、失敗の表示を消す。
  function requestDelete(preset: Preset | null) {
    setTarget(preset);
    deletion.setFailure(null);
  }

  async function confirm(preset: Preset) {
    const result = await deletion.run(
      true,
      () => reference.deletePreset(preset.id),
      (outcome) => (outcome.status === "ok" ? null : true),
    );
    if (result.status !== "ok") return;
    setRemovedIds((ids) => [...ids, preset.id]);
    setTarget(null);
  }

  return {
    removedIds,
    requestDelete,
    // 確認のダイアログへ渡す値。確認中のプリセットが無ければnull。
    dialog: target && {
      preset: target,
      onClose: () => requestDelete(null),
      onConfirm: () => void confirm(target),
      busy: deletion.pending !== null,
      failed: deletion.failure !== null,
    },
  };
}
