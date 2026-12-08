"use client";

import { Popover } from "@base-ui/react/popover";
import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { BusyButton } from "@/components/ui/busy-button";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { HeaderPanel, HeaderPanelScrollArea } from "./header-panel";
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

// ヘッダーのアイコンと、その直下の出力のパネル。modalにせず、開いている間も外側を操作できる。
// 出力を始めるとパネルを閉じ、出力中はアイコンを進捗の輪にする。閉じても出力は続き、中止は画面を離れたときだけである。
// 結果は、パネルを閉じる操作まで保つ。閉じている間に終わった結果のうち、ファイルを保存できなかったもの(失敗、対象0件)は、フォーカスを移さずにパネルを開いて示し、完了は次に開いたパネルに示す。
export function HistoryExportDialog(source: RoundExportSource) {
  const [open, setOpen] = useState(false);
  const { state, start, reset } = useRoundExport(source);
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
      <HeaderPanel keepFocus={!open}>
        <ExportPanelBody state={state} onRun={run} />
      </HeaderPanel>
    </Popover.Root>
  );
}

// 読み上げの名前は常に「CSV出力」で、出力中の進捗は説明として持つ。
function ExportTrigger({ state }: { state: RoundExportState }) {
  const t = useTranslations("rounds");
  const progressId = useId();
  const loading = state.status === "loading";
  return (
    <Popover.Trigger
      className={cn(buttonVariants({ variant: "ghost" }), "size-8 px-0")}
      aria-describedby={loading ? progressId : undefined}
    >
      <span className="sr-only">{t("exportAction")}</span>
      {loading ? (
        <>
          <ProgressRing percent={state.percent} />
          <span id={progressId} hidden>
            {t("exportProgress", { percent: String(state.percent) })}
          </span>
        </>
      ) : (
        <Download aria-hidden="true" className="size-6" />
      )}
    </Popover.Trigger>
  );
}

// 出力の進捗の割合を示すドーナツ状の輪。大きさと色は、置き換えるアイコンに合わせる。
function ProgressRing({ percent }: { percent: number }) {
  return (
    <svg
      aria-hidden="true"
      data-testid="export-progress-ring"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      className="size-6 -rotate-90"
    >
      <circle cx={12} cy={12} r={9} className="opacity-20" />
      <circle
        cx={12}
        cy={12}
        r={9}
        pathLength={100}
        strokeDasharray={`${percent} 100`}
      />
    </svg>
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
        {state.status === "loading"
          ? t("exportProgress", { percent: String(state.percent) })
          : t("exportRun")}
      </BusyButton>
      <div role="status" className="shrink-0">
        <ExportStatus state={state} />
      </div>
    </>
  );
}
