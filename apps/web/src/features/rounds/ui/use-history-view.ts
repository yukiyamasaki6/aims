"use client";

import { useEffect, useState } from "react";
import type { HistoryViewMemory } from "../application/history-view-memory";
import type { HistoryInput } from "../domain/history-view-state";

// 履歴の条件を、表示の開始後に記憶から読み、検索のたびに記憶へ書く。`input`は記憶を読み終えるまでnull。
export function useHistoryView(memory: HistoryViewMemory) {
  const [input, setInput] = useState<HistoryInput | null>(null);

  useEffect(() => setInput(memory.read()), [memory]);

  const applyInput = (next: HistoryInput) => {
    setInput(next);
    memory.write(next);
  };

  return { input, applyInput };
}
