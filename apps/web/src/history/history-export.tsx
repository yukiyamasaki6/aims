"use client";

import { Download, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";
import {
  BusyButton,
  buttonVariants,
  cn,
  HeaderPanel,
  HeaderPanelScrollArea,
  Popover,
  PopoverTrigger,
} from "@/ui";
import type { CsvExportState } from "./history";
import { useHistory } from "./history-context";
import type { HistoryInput } from "./input";

type CsvExportFailure = Exclude<CsvExportState, "idle" | "running">;

// 保存の開始の直後にURLを解放すると保存に失敗し得るため、後で解放する。画面を移った後にも呼ばれるため、画面の状態を持たない。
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

// 保存できなかった結果。出力前と処理中は何も出さない。
function ExportFailure({ failure }: { failure: CsvExportFailure | null }) {
  const t = useTranslations("rounds");
  const sharedText = useTranslations("shared");
  const message = (text: string) => (
    <p className="mt-3 text-center text-destructive text-sm">{text}</p>
  );
  switch (failure) {
    case null:
      return null;
    case "empty":
      return <p className="mt-3 text-center text-sm">{t("exportEmpty")}</p>;
    case "offline":
      return message(sharedText("offline"));
    case "error":
      return message(t("exportFailed"));
  }
}

// ヘッダーのアイコンと、その直下の出力のパネル。modalにせず、開いている間も外側を操作できる。
// 出力を始めるとパネルを閉じ、出力中はアイコンをスピナーにする。閉じても、ほかの画面へ移っても、出力は続く。
// 保存できたら出力前の状態に戻る。保存できなかった結果(失敗、対象0件)は、パネルを開いて示し、パネルを閉じる操作まで保つ(離れて戻っても示す)。
export function HistoryExportDialog({ input }: { input: HistoryInput }) {
  const t = useTranslations("rounds");
  const [open, setOpen] = useState(false);
  const { csvExport } = useHistory();
  const state = useSyncExternalStore(
    csvExport.watch,
    csvExport.read,
    csvExport.read,
  );
  const loading = state === "running";
  const failure = state === "idle" || state === "running" ? null : state;
  const run = () => {
    csvExport.start(input, saveCsv);
    setOpen(false);
  };
  return (
    <Popover
      open={open || failure !== null}
      onOpenChange={(next) => {
        if (!next) csvExport.dismiss();
        setOpen(next);
      }}
    >
      <ExportTrigger loading={loading} />
      <HeaderPanel label={t("exportAction")}>
        <ExportPanelBody loading={loading} failure={failure} onRun={run} />
      </HeaderPanel>
    </Popover>
  );
}

// 読み上げの名前は常に「CSV出力」。
function ExportTrigger({ loading }: { loading: boolean }) {
  const t = useTranslations("rounds");
  return (
    <PopoverTrigger
      aria-label={t("exportAction")}
      className={cn(buttonVariants({ variant: "ghost" }), "size-8 px-0")}
    >
      {loading ? (
        <Loader2
          aria-hidden="true"
          data-testid="export-spinner"
          className="size-6 animate-spin"
        />
      ) : (
        <Download aria-hidden="true" className="size-6" />
      )}
    </PopoverTrigger>
  );
}

function ExportPanelBody({
  loading,
  failure,
  onRun,
}: {
  loading: boolean;
  failure: CsvExportFailure | null;
  onRun: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <>
      {/* 説明だけがスクロールし、下の出力のボタンと結果は常に見える。 */}
      <HeaderPanelScrollArea>
        <p className="text-sm">{t("exportDescription")}</p>
      </HeaderPanelScrollArea>
      <BusyButton
        type="button"
        className="mt-4 w-full"
        busy={loading}
        onClick={onRun}
      >
        {t("exportRun")}
      </BusyButton>
      <div role="status" className="shrink-0">
        <ExportFailure failure={failure} />
      </div>
    </>
  );
}
