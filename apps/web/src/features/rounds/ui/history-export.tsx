"use client";

import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BusyButton } from "@/components/ui/busy-button";
import { buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  type RoundExportSource,
  type RoundExportState,
  useRoundExport,
} from "./use-round-export";

// 結果かエラー。出力前と処理中は何も出さない。
function ExportStatus({ state }: { state: RoundExportState }) {
  const t = useTranslations("rounds");
  const failure = (message: string) => (
    <p className="mt-3 text-center text-destructive text-sm">{message}</p>
  );
  switch (state.status) {
    case "idle":
    case "loading":
      return null;
    case "complete":
    case "empty":
      return (
        <p className="mt-3 text-center text-sm">
          {t(state.status === "empty" ? "exportEmpty" : "exportComplete")}
        </p>
      );
    case "offline":
      return failure(t("fetchOffline"));
    case "error":
      return failure(
        t(
          state.reason === "unauthenticated"
            ? "fetchFailure.unauthenticated"
            : "exportFailed",
        ),
      );
  }
}

// ヘッダーのアイコンと、出力のダイアログ。ダイアログを閉じる操作の時点で実行を無効にする。
export function HistoryExportDialog(source: RoundExportSource) {
  const t = useTranslations("rounds");
  const [open, setOpen] = useState(false);
  const { state, start, reset } = useRoundExport(source);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        setOpen(next);
      }}
    >
      <DialogTrigger
        className={cn(buttonVariants({ variant: "ghost" }), "size-8 px-0")}
      >
        <span className="sr-only">{t("exportAction")}</span>
        <Download aria-hidden="true" className="size-6" />
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="sr-only">{t("exportAction")}</DialogTitle>
        <p className="text-sm">{t("exportDescription")}</p>
        <p className="mt-2 text-muted-foreground text-sm">
          {t("exportStopNotice")}
        </p>
        <BusyButton
          type="button"
          className="mt-4 w-full"
          busy={state.status === "loading"}
          onClick={start}
        >
          {state.status === "loading"
            ? t("exportProgress", { percent: String(state.percent) })
            : t("exportRun")}
        </BusyButton>
        <div role="status">
          <ExportStatus state={state} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
