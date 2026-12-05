"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type {
  FetchFailure,
  FetchResult,
  FetchView,
} from "../domain/fetch-status";
import type { HistoryCondition } from "../domain/history-view-state";
import type { LoadedRoundsList, LocalRoundsList } from "../domain/round-list";
import { useRoundProcedures } from "./rounds-context";

export type RoundExportState =
  | { status: "idle" }
  | { status: "loading"; percent: number }
  | { status: "complete" | "empty" | "offline" }
  | { status: "error"; reason: FetchFailure };

export type RoundExportSource = {
  condition: HistoryCondition;
  // 点数一覧の取得の状態、端末の入力中、この画面で削除したID。
  view: FetchView<LoadedRoundsList>;
  local: LocalRoundsList | null;
  removed: ReadonlySet<string>;
};

// 端末のローカル時刻で、`aims_scores_YYYYMMDD_HHmmss.csv`の形の名前にする。
function csvFileNameOf(now: Date): string {
  const [month, day, hours, minutes, seconds] = [
    now.getMonth() + 1,
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
  ].map((value) => String(value).padStart(2, "0"));
  return `aims_scores_${now.getFullYear()}${month}${day}_${hours}${minutes}${seconds}.csv`;
}

// 保存の開始の直後にURLを解放すると保存に失敗し得るため、後で解放する。
function saveCsv(file: Blob) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = csvFileNameOf(new Date());
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

// ファイルがあれば保存へ渡し、結果の状態にする。
function savedStateOf(result: FetchResult<Blob | null>): RoundExportState {
  if (result.status === "ok") {
    if (result.data === null) return { status: "empty" };
    saveCsv(result.data);
    return { status: "complete" };
  }
  // 出力と的の取得は`not-found`を返さない。
  return result as Exclude<typeof result, { status: "not-found" }>;
}

// CSV出力の実行の状態と世代。`reset`と画面の離脱で実行を無効にし、無効な実行の進捗と結果は反映も保存もしない。
export function useRoundExport(source: RoundExportSource) {
  const { condition, view, local, removed } = source;
  const { roundExport } = useRoundProcedures();
  const [state, setState] = useState<RoundExportState>({ status: "idle" });
  const generation = useRef(0);
  useLayoutEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  const execute = async () => {
    const current = ++generation.current;
    const isCurrent = () => generation.current === current;
    setState({ status: "loading", percent: 0 });
    try {
      const result = await roundExport.exportRounds({
        condition,
        // 開始の時点の除外の状態。一覧の内容を表示できていないときはnull。
        exclusions:
          view.status === "ok" && local !== null
            ? { local, removed, deleted: view.data.deleted }
            : null,
        isCurrent,
        // 手続きは、実行が有効なときだけ進捗を知らせる。
        onProgress: (percent) => setState({ status: "loading", percent }),
      });
      if (!isCurrent()) return;
      setState(savedStateOf(result));
    } catch {
      if (isCurrent()) setState({ status: "error", reason: "failed" });
    }
  };

  // 出力を始めたかを返す。出力中は始めない。
  const start = () => {
    if (state.status === "loading") return false;
    void execute();
    return true;
  };

  const reset = () => {
    generation.current += 1;
    setState({ status: "idle" });
  };

  return { state, start, reset };
}
