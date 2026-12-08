"use client";

import { type RefObject, useState } from "react";
import type { Preset } from "../domain/preset";
import { useRoundProcedures } from "./rounds-context";

// 選択中のプリセット（なければプリセット無し）でラウンドを開始する。開始の手続きが詳細画面へ遷移する。
// 実行中は戻さない。手続きが進めた遷移の完了まで、この部品は残り、戻すと遷移の前に再び押せるため。アンマウントで破棄される。
export function useStartRound(
  selectedPreset: Preset | null,
  mountedRef: RefObject<boolean>,
) {
  const { roundStart } = useRoundProcedures();
  const [submitting, setSubmitting] = useState(false);

  function handleStart() {
    setSubmitting(true);
    return roundStart.startRound(selectedPreset, () => mountedRef.current);
  }

  return { submitting, handleStart };
}
