"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { FetchState } from "@/components/fetch-state";
import { ScreenFrame } from "@/components/screen-frame";
import { BusyButton } from "@/components/ui/busy-button";
import { BlockingConfirmDialog } from "@/components/ui/confirm-dialog";
import { useFetchResult } from "@/hooks/use-fetch-result";
import { useHydrated } from "@/hooks/use-hydrated";
import { useMountedRef } from "@/hooks/use-mounted-ref";
import { withSaved } from "../domain/fetch-status";
import type { Preset, Presets } from "../domain/preset";
import { presetListView } from "../domain/preset-list-view";
import { BackLink } from "./back-link";
import { PresetListSkeleton, PresetSections } from "./preset-list";
import { useRoundProcedures } from "./rounds-context";
import { usePresetDelete } from "./use-preset-delete";
import { useStartRound } from "./use-start-round";

export function RoundPresetSelect() {
  const { fetching, whenOnline } = useRoundProcedures();
  const { view: fetched, retry } = useFetchResult(
    () => fetching.fetchPresets(),
    whenOnline,
  );
  // 保存済みは描画の後に読む。初回の描画を静的な枠と同じにして、ハイドレーションの不一致を避けるため。
  const [saved, setSaved] = useState<Presets | null>(null);
  useEffect(() => setSaved(fetching.savedPresets()), [fetching]);
  const view = withSaved(fetched, saved);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const mountedRef = useMountedRef();
  const hydrated = useHydrated();
  const { removedIds, setPresetToDelete, dialog } = usePresetDelete();

  const {
    personal: personalPresets,
    global: globalPresets,
    selected: selectedPreset,
  } = presetListView(view, removedIds, selectedId);
  const { submitting, handleStart } = useStartRound(selectedPreset, mountedRef);

  function toggleSelect(id: string) {
    setSelectedId((prev) => (prev === id ? null : id));
  }

  return (
    <NewRoundFrame>
      <main
        data-hydrated={hydrated}
        className="flex h-full flex-col overflow-hidden"
      >
        <div className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 overflow-y-auto px-8 py-4">
          {view.status === "ok" ? (
            <PresetSections
              personalPresets={personalPresets}
              globalPresets={globalPresets}
              selectedId={selectedId}
              onToggle={toggleSelect}
              onDelete={setPresetToDelete}
            />
          ) : (
            <FetchState
              view={view}
              onRetry={retry}
              loading={<PresetListSkeleton />}
            />
          )}
        </div>

        <StartBar
          submitting={submitting}
          selectedPreset={selectedPreset}
          onStart={handleStart}
        />

        <DeletePresetDialog {...dialog} />
      </main>
    </NewRoundFrame>
  );
}

function NewRoundFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("rounds");
  return (
    <ScreenFrame
      title={t("newRoundTitle")}
      leading={<BackLink origin="home" />}
    >
      {children}
    </ScreenFrame>
  );
}

function StartBar({
  submitting,
  selectedPreset,
  onStart,
}: {
  submitting: boolean;
  selectedPreset: Preset | null;
  onStart: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="border-t bg-card shadow-lg">
      <div className="mx-auto flex w-full max-w-xl flex-col gap-2 p-4">
        <p className="text-center font-medium text-sm">{t("startNotice")}</p>
        <BusyButton
          type="button"
          busy={submitting}
          data-testid="round-start-button"
          onClick={onStart}
        >
          {selectedPreset
            ? t("startWithPreset", { name: selectedPreset.name })
            : t("startWithoutPreset")}
        </BusyButton>
      </div>
    </div>
  );
}

function DeletePresetDialog({
  preset,
  onClose,
  onConfirm,
  busy,
  failed,
}: {
  preset: Preset | null;
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
  failed: boolean;
}) {
  const t = useTranslations("rounds");
  return (
    <BlockingConfirmDialog
      open={preset !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      description={t("presetDeleteConfirm", { name: preset?.name ?? "" })}
      onConfirm={onConfirm}
      busy={busy}
      error={failed ? t("presetDeleteFailed") : null}
    />
  );
}
