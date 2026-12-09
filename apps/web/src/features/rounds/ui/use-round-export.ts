"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { HistoryInput } from "../domain/history-view-state";
import { useRoundProcedures } from "./rounds-context";

export type RoundExportState =
  | { status: "idle" | "loading" | "empty" | "offline" }
  | { status: "error" };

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
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ファイルがあれば保存へ渡して出力前の状態に戻し、保存できなかったときは結果の状態にする。
function savedStateOf(result: FetchResult<Blob | null>): RoundExportState {
  if (result.status !== "ok") return result;
  if (result.data === null) return { status: "empty" };
  saveCsv(result.data);
  return { status: "idle" };
}

// CSV出力の実行の状態。画面の離脱で実行を無効にし、無効な実行の結果は反映も保存もしない。
// 手続きの例外は扱わない。起きうるのは端末への的の一覧の保存の失敗と、DBの参照の制約で起きない的の欠落だけである。
export function useRoundExport(input: HistoryInput) {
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
    setState({ status: "loading" });
    const result = await roundExport.exportRounds({ input, isCurrent });
    if (!isCurrent()) return;
    setState(savedStateOf(result));
  };

  const start = () => void execute();
  const reset = () => setState({ status: "idle" });

  return { state, start, reset };
}
