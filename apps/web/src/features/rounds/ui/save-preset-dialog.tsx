"use client";

import { Popover } from "@base-ui/react/popover";
import { useTranslations } from "next-intl";
import { type Dispatch, type SetStateAction, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { generatePresetName } from "../domain/preset-save";
import { compareDistancePosition } from "../domain/scorecard-scoring";
import type { Distance } from "../domain/scorecard-types";
import { lookupTargetFace, type TargetFaceOption } from "../domain/target-face";
import { HeaderPanel, HeaderPanelScrollArea } from "./header-panel";
import { PresetInfo } from "./preset-info";
import { useRoundProcedures } from "./rounds-context";
import {
  CLOSED_PRESET_DIALOG,
  changePresetDialogOpen,
  finishPresetSave,
  type PresetDialogState,
  startPresetSave,
} from "./save-preset-dialog-state";

export function SavePresetDialog({
  roundName,
  format,
  bowType,
  distances,
  targetFaces,
}: {
  roundName: string;
  format: string;
  bowType: string;
  distances: Distance[];
  targetFaces: TargetFaceOption[];
}) {
  const t = useTranslations("rounds");
  const { presetSaving } = useRoundProcedures();
  const [state, setState] = useState(CLOSED_PRESET_DIALOG);

  async function handleSave() {
    const source = { format, bowType, distances };
    const start = startPresetSave(state, source);
    // 描画の後に届いた結果を失わないよう、状態は最新の値から作る。
    setState((prev) => startPresetSave(prev, source).state);
    if (start.type === "invalid") return;

    const result = await presetSaving.savePreset(start.preset);
    setState((prev) => finishPresetSave(prev, state.name, result));
  }

  // 背景を暗くしないポップオーバーで出す。modalにせず、開いている間も外側を操作できる。外側を押すと、閉じると同時に押した対象の操作も行う。保存を始めると閉じ、保存中もいつでも開閉と保存ができる。失敗したときだけ自動で開く。
  return (
    <Popover.Root
      open={state.open}
      onOpenChange={(open, details) => {
        // 示していない失敗がある間は、フォーカスの移動では閉じない。外側のボタンを押すと、閉じる要求がフォーカスの移動と押下の2回届き、次の失敗を示した直後に閉じて見逃すため。
        if (details.reason === "focus-out" && state.unshown.length > 0) {
          details.cancel();
          return;
        }
        setState((prev) => changePresetDialogOpen(prev, open, roundName));
      }}
    >
      {/* ヘッダーの幅を抑えるため、見える表示は「プリセット」にする。背景と枠の無い文字にし、ヘッダーのほかの操作と同じく、hoverの変化は持たず、フォーカス表示はブラウザの既定を使う。 */}
      <Popover.Trigger
        data-testid="save-as-preset-trigger"
        aria-label={t("presetSaveTrigger")}
        className="mx-1 inline-flex h-7 shrink-0 cursor-pointer select-none items-center whitespace-nowrap px-[7px] font-medium text-[0.8rem] text-foreground"
      >
        {t("presetSaveTriggerShort")}
      </Popover.Trigger>
      {/* 保存の失敗は送信の後に自動で開くため、そのエラーを持って開くときは、フォーカスを移さない。 */}
      <HeaderPanel
        className="gap-3"
        keepFocus={state.error !== null && state.error !== "nameTooLong"}
      >
        <PresetDialogBody
          state={state}
          setState={setState}
          format={format}
          bowType={bowType}
          distances={distances}
          targetFaces={targetFaces}
          onSave={handleSave}
        />
      </HeaderPanel>
    </Popover.Root>
  );
}

function PresetDialogBody({
  state,
  setState,
  format,
  bowType,
  distances,
  targetFaces,
  onSave,
}: {
  state: PresetDialogState;
  setState: Dispatch<SetStateAction<PresetDialogState>>;
  format: string;
  bowType: string;
  distances: Distance[];
  targetFaces: TargetFaceOption[];
  onSave: () => void;
}) {
  const t = useTranslations("rounds");
  // 距離がないときは、押す前から理由を示し、保存を押せなくする。
  const noDistances = distances.length === 0;
  const shown = noDistances ? "noDistances" : state.error;
  return (
    <>
      <Popover.Title className="sr-only">{t("presetSaveTitle")}</Popover.Title>
      {/* 構成内容だけがスクロールし、下の名前の欄と保存のボタンは常に見える。 */}
      <HeaderPanelScrollArea>
        <PresetInfo
          format={format}
          bowType={bowType}
          distances={[...distances].sort(compareDistancePosition).map((d) => ({
            key: d.id,
            distance: d.distance,
            isMarked: d.is_marked,
            face: lookupTargetFace(targetFaces, d.target_face_id),
            arrowsPerEnd: d.arrows_per_end,
            totalEnds: d.total_ends,
          }))}
        />
      </HeaderPanelScrollArea>
      <div className="flex shrink-0 flex-col gap-1">
        <label
          htmlFor="save-as-preset-name"
          className="text-muted-foreground text-xs"
        >
          {t("presetName")}
        </label>
        <Input
          id="save-as-preset-name"
          // 入力欄の固有の幅でパネルを広げず、ほかの中身で決まる幅いっぱいにする。背景は、パネルの灰色を透かさない。
          className="w-0 min-w-full bg-card"
          data-testid="save-as-preset-name"
          placeholder={generatePresetName(distances)}
          value={state.name}
          onChange={(e) => {
            const name = e.target.value;
            setState((prev) => ({ ...prev, name }));
          }}
          aria-invalid={Boolean(shown)}
        />
        {shown && (
          <p className="text-destructive text-sm">
            {t(`presetSaveFailure.${shown}`)}
          </p>
        )}
      </div>
      <Button
        type="button"
        disabled={noDistances}
        data-testid="save-as-preset-confirm"
        onClick={onSave}
      >
        {t("presetSaveConfirm")}
      </Button>
    </>
  );
}
