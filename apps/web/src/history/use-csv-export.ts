"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { FetchResult } from "@/action";
import { useHistory } from "./history-context";
import type { HistoryInput } from "./input";

export type CsvExportState = {
  status: "idle" | "loading" | "empty" | "offline" | "error";
};

// 保存の開始の直後にURLを解放すると保存に失敗し得るため、後で解放する。
function saveCsv(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// CSV出力の実行の状態。画面の離脱で実行を無効にし、無効な実行の結果は反映も保存もしない。
// ファイルがあれば、保存を渡した時点の端末の日時の名前で保存へ渡して出力前の状態に戻し、保存できなかったときは結果の状態にする。
export function useCsvExport(input: HistoryInput) {
  const history = useHistory();
  const [state, setState] = useState<CsvExportState>({ status: "idle" });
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
    const result: FetchResult<Blob | null> = await history.exportRounds({
      input,
      isCurrent,
    });
    if (!isCurrent()) return;
    if (result.status !== "ok") return setState(result);
    if (result.data === null) return setState({ status: "empty" });
    saveCsv(result.data, history.csvFileName());
    setState({ status: "idle" });
  };

  const start = () => void execute();
  const reset = () => setState({ status: "idle" });

  return { state, start, reset };
}
