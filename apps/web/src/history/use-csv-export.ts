"use client";

import { useLayoutEffect, useRef } from "react";
import { useOperation } from "@/ui";
import { useHistory } from "./history-context";
import type { HistoryInput } from "./input";

// 保存できなかった結果。empty: 対象が0件。
export type CsvExportFailure = "empty" | "offline" | "error";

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

// CSV出力の実行。画面の離脱で実行を無効にし、離脱の後は保存しない。
// ファイルがあれば、保存を渡した時点の端末の日時の名前で保存へ渡し、保存できなかったときは失敗にする。
export function useCsvExport(input: HistoryInput) {
  const history = useHistory();
  const { pending, failure, setFailure, run } = useOperation<
    true,
    CsvExportFailure
  >();
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const start = () =>
    void run(
      true,
      async () => {
        const result = await history.exportRounds({
          input,
          isCurrent: () => alive.current,
        });
        if (alive.current && result.status === "ok" && result.data !== null) {
          saveCsv(result.data, history.csvFileName());
        }
        return result;
      },
      (result) => {
        if (result.status !== "ok") return result.status;
        return result.data === null ? "empty" : null;
      },
    );
  const reset = () => setFailure(null);

  return { loading: pending !== null, failure, start, reset };
}
