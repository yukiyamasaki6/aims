"use client";

import { Popover } from "@base-ui/react/popover";
import { Download, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BusyButton } from "@/components/ui/busy-button";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { HistoryInput } from "../domain/history-view-state";
import { HeaderPanel, HeaderPanelScrollArea } from "./header-panel";
import { type RoundExportState, useRoundExport } from "./use-round-export";

// 結果かエラー。出力前と処理中は何も出さない。
function ExportStatus({ state }: { state: RoundExportState }) {
  const t = useTranslations("rounds");
  const sharedText = useTranslations("shared");
  const failure = (message: string) => (
    <p className="mt-3 text-center text-destructive text-sm">{message}</p>
  );
  switch (state.status) {
    case "idle":
    case "loading":
      return null;
    case "empty":
      return <p className="mt-3 text-center text-sm">{t("exportEmpty")}</p>;
    case "offline":
      return failure(sharedText("fetchOffline"));
    case "error":
      return failure(t("exportFailed"));
  }
}

// ヘッダーのアイコンと、その直下の出力のパネル。modalにせず、開いている間も外側を操作できる。
// 出力を始めるとパネルを閉じ、出力中はアイコンをスピナーにする。閉じても出力は続き、中止は画面を離れたときだけである。
// 保存できたら出力前の状態に戻る。保存できなかった結果(失敗、対象0件)は、パネルを開いて示し、パネルを閉じる操作まで保つ。
export function HistoryExportDialog({ input }: { input: HistoryInput }) {
  const [open, setOpen] = useState(false);
  const { state, start, reset } = useRoundExport(input);
  const unsaved =
    state.status === "empty" ||
    state.status === "offline" ||
    state.status === "error";
  const run = () => {
    start();
    setOpen(false);
  };
  return (
    <Popover.Root
      open={open || unsaved}
      onOpenChange={(next) => {
        if (!next && state.status !== "loading") reset();
        setOpen(next);
      }}
    >
      <ExportTrigger state={state} />
      <HeaderPanel>
        <ExportPanelBody state={state} onRun={run} />
      </HeaderPanel>
    </Popover.Root>
  );
}

// 読み上げの名前は常に「CSV出力」。
function ExportTrigger({ state }: { state: RoundExportState }) {
  const t = useTranslations("rounds");
  return (
    <Popover.Trigger
      className={cn(buttonVariants({ variant: "ghost" }), "size-8 px-0")}
    >
      <span className="sr-only">{t("exportAction")}</span>
      {state.status === "loading" ? (
        <Loader2
          aria-hidden="true"
          data-testid="export-spinner"
          className="size-6 animate-spin"
        />
      ) : (
        <Download aria-hidden="true" className="size-6" />
      )}
    </Popover.Trigger>
  );
}

function ExportPanelBody({
  state,
  onRun,
}: {
  state: RoundExportState;
  onRun: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <>
      <Popover.Title className="sr-only">{t("exportAction")}</Popover.Title>
      {/* 説明だけがスクロールし、下の出力のボタンと結果は常に見える。 */}
      <HeaderPanelScrollArea>
        <p className="text-sm">{t("exportDescription")}</p>
      </HeaderPanelScrollArea>
      <BusyButton
        type="button"
        className="mt-4 w-full"
        busy={state.status === "loading"}
        onClick={onRun}
      >
        {t("exportRun")}
      </BusyButton>
      <div role="status" className="shrink-0">
        <ExportStatus state={state} />
      </div>
    </>
  );
}
