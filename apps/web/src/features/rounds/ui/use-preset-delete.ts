"use client";

import { useState } from "react";
import type { Preset } from "../domain/preset";
import { useRoundProcedures } from "./rounds-context";

// 個人プリセットの削除。確認中のプリセットと、削除済みのIDと、削除の実行中と失敗の状態を持つ。
export function usePresetDelete() {
  const { presetDeletion } = useRoundProcedures();
  // 削除済みの個人プリセットは取得結果から除いて表示する。
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [presetToDelete, setPresetToDeleteState] = useState<Preset | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  // 確認の対象を変える。閉じる(null)とき、失敗の表示を消す。
  function setPresetToDelete(preset: Preset | null) {
    setPresetToDeleteState(preset);
    setFailed(false);
  }

  async function confirmDelete() {
    if (!presetToDelete) return;
    setDeleting(true);
    setFailed(false);
    const result = await presetDeletion.deletePreset(presetToDelete.id);
    setDeleting(false);
    if (result === "failed") {
      setFailed(true);
      return;
    }

    setRemovedIds((prev) => [...prev, presetToDelete.id]);
    setPresetToDelete(null);
  }

  return {
    removedIds,
    setPresetToDelete,
    // 確認ダイアログに渡す値。
    dialog: {
      preset: presetToDelete,
      onClose: () => setPresetToDelete(null),
      onConfirm: confirmDelete,
      busy: deleting,
      failed,
    },
  };
}
