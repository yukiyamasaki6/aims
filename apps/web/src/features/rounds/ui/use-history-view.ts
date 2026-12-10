"use client";

import { useState } from "react";
import type { HistoryViewMemory } from "../application/history-view-memory";
import type { HistoryInput } from "../domain/history-view-state";

// 履歴の条件を、最初の描画で記憶から読み、検索のたびに記憶へ書く。
// 記憶はブラウザでだけ読める。呼ぶ画面は静的な枠に描かれない(Suspenseの内側で、先にURLの検索部を読む)。
export function useHistoryView(memory: HistoryViewMemory) {
  const [input, setInput] = useState(() => memory.read());

  const applyInput = (next: HistoryInput) => {
    setInput(next);
    memory.write(next);
  };

  return { input, applyInput };
}
