"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, useSyncExternalStore } from "react";
import { ROUNDS_PATH } from "@/routes";
import { ScreenFrame } from "@/shell";
import {
  BlockingConfirmDialog,
  BusyButton,
  FetchState,
  useFetchResult,
  WaitingSpinner,
} from "@/ui";
import { BackLink } from "../parts";
import { useReference } from "../reference";
import type { Preset } from "../rules";
import { SheetReadingAction } from "../sheet-reading";
import { presetListOf } from "./preset-list";
import { PresetSections } from "./preset-sections";
import { useRoundStart } from "./round-start-context";
import { usePresetDelete } from "./use-preset-delete";

// 変わらない値の購読(水和の間かどうかだけを読む)。
function subscribeNothing() {
  return () => {};
}

// 開始の画面(/rounds/new)。プリセット(個人と公式)を選んで、または選ばずに、ラウンドを開始する。
// 開始は、プリセットの一覧の取得も履歴の取得も待たない。取得が終わる前と、取得できないときは、端末の写しを出す。節の見出しは、失敗のとき消えるので、一覧と一緒に出す。
export function RoundStartScreen() {
  const t = useTranslations("rounds");
  const { presets, whenOnline } = useReference();
  const {
    view: fetched,
    retrying,
    reload,
  } = useFetchResult(presets.fetch, whenOnline);
  // 写しは、最初の読み込み(水和)では描画の後に読み、最初の描画を静的な枠と同じにする。アプリの中の移動では、最初の描画で読む。
  const onClient = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  const saved = useMemo(
    () => (onClient ? presets.saved() : null),
    [onClient, presets],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { removedIds, requestDelete, dialog } = usePresetDelete();
  const list = presetListOf(fetched, saved, removedIds, selectedId);

  return (
    <ScreenFrame
      title={t("newRoundTitle")}
      leading={<BackLink to={ROUNDS_PATH} />}
    >
      <main className="flex h-full flex-col overflow-hidden">
        <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 overflow-y-auto px-8 py-4">
          <WaitingSpinner waiting={list.status === "loading"} />
          {list.status === "ok" && (
            <PresetSections
              personal={list.personal}
              global={list.global}
              selectedId={selectedId}
              onToggle={(id) =>
                setSelectedId((prev) => (prev === id ? null : id))
              }
              onDelete={requestDelete}
            />
          )}
          {(list.status === "offline" || list.status === "error") && (
            <FetchState view={list} retrying={retrying} onRetry={reload} />
          )}
        </div>

        <StartBar selected={list.selected} />

        {dialog && (
          <BlockingConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) dialog.onClose();
            }}
            description={t("presetDeleteConfirm", { name: dialog.preset.name })}
            onConfirm={dialog.onConfirm}
            busy={dialog.busy}
            error={dialog.failed ? t("presetDeleteFailed") : null}
          />
        )}
      </main>
    </ScreenFrame>
  );
}

// 選んでいるプリセット(無ければプリセット無し)でラウンドを開始する操作と、近射を始める操作。開始の手続きが詳細の画面へ移す。
// 押した後は、移らないと決まったときだけ処理中を戻す。移ったときに戻すと、画面が替わる前に再び押せるため。
function StartBar({ selected }: { selected: Preset | null }) {
  const t = useTranslations("rounds");
  const roundStart = useRoundStart();
  const [submitting, setSubmitting] = useState<"round" | "blankBale" | null>(
    null,
  );
  async function begin(
    operation: "round" | "blankBale",
    start: () => Promise<boolean>,
  ) {
    setSubmitting(operation);
    if (!(await start())) setSubmitting(null);
  }
  return (
    <div className="border-t bg-card shadow-lg">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2 p-4">
        <p className="text-center font-medium text-sm">{t("startNotice")}</p>
        {/* 近射を始める操作を左、ラウンドを開始する操作を右に並べる。開始の文言はプリセット名で長くなるので、残りの幅に収めて省略する。 */}
        <div className="flex flex-wrap gap-2">
          <BusyButton
            type="button"
            variant="outline"
            busy={submitting !== null}
            spinner={submitting === "blankBale"}
            data-testid="blank-bale-start-button"
            onClick={() => void begin("blankBale", roundStart.startBlankBale)}
          >
            {t("startBlankBale")}
          </BusyButton>
          <SheetReadingAction start={roundStart.startFromSheet} />
          <BusyButton
            type="button"
            busy={submitting !== null}
            spinner={submitting === "round"}
            data-testid="round-start-button"
            className="min-w-0 flex-1"
            onClick={() =>
              void begin("round", () => roundStart.start(selected))
            }
          >
            <span className="truncate">
              {selected
                ? t("startWithPreset", { name: selected.name })
                : t("startWithoutPreset")}
            </span>
          </BusyButton>
        </div>
      </div>
    </div>
  );
}
