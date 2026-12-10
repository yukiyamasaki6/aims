"use client";

import { useState } from "react";
import { useReference } from "../reference";
import type { Preset } from "../rules";

// 個人プリセットの削除。確認中のプリセット、この画面で削除したID、削除の実行中と失敗を持つ。
// 削除は、結果が出るまで確認を閉じない(R-D17)。届かなかった・オフライン・拒否は失敗として確認に示し、再試行できる。
export function usePresetDelete() {
  const reference = useReference();
  // 削除したプリセットは、表示中の一覧から除く(写しの取り直しは、書き込みの持ち主が背景で行う)。
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [target, setTarget] = useState<Preset | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // 確認の対象を変える。閉じる(null)ときも、失敗の表示を消す。
  function requestDelete(preset: Preset | null) {
    setTarget(preset);
    setFailed(false);
  }

  async function confirm(preset: Preset) {
    setBusy(true);
    setFailed(false);
    const result = await reference.deletePreset(preset.id);
    setBusy(false);
    if (result.status !== "ok") {
      setFailed(true);
      return;
    }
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
      busy,
      failed,
    },
  };
}
