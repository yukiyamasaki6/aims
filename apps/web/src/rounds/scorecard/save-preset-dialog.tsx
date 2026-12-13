"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  BusyButton,
  HeaderPanel,
  HeaderPanelScrollArea,
  Input,
  Popover,
  PopoverTrigger,
} from "@/ui";
import { PresetInfo } from "../parts";
import { useReference } from "../reference";
import {
  compareDistancePosition,
  type Distance,
  lookupTargetFace,
  NAME_MAX_LENGTH,
  type TargetFaceOption,
} from "../rules";
import {
  CLOSED_PRESET_DIALOG,
  changePresetDialogOpen,
  finishPresetSave,
  generatePresetName,
  startPresetSave,
} from "./preset-save";

// 表示中の構成を、プリセットとして保存するパネル。背景を暗くしないポップオーバーで、開いている間も外側を操作できる。
// 保存を始めると閉じ、保存の間も開閉と画面の移動ができ、次の保存は終わるまで押せない。失敗したときだけ自動で開く。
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
  const reference = useReference();
  const [state, setState] = useState(CLOSED_PRESET_DIALOG);

  async function save() {
    const start = startPresetSave(state, { format, bowType, distances });
    setState(start.state);
    if (start.type === "invalid") return;
    const result = await reference.savePreset(start.preset);
    setState((prev) => finishPresetSave(prev, state.name, result));
  }

  // 距離がないときは、押す前から理由を示し、保存を押せなくする。
  const noDistances = distances.length === 0;
  const shown = noDistances ? "noDistances" : state.error;
  return (
    <Popover
      open={state.open}
      onOpenChange={(open) =>
        setState((prev) => changePresetDialogOpen(prev, open, roundName))
      }
    >
      {/* ヘッダーの幅を抑えるため、見える表示は「プリセット」にする。背景と枠の無い文字にし、ホバーの変化は持たない。 */}
      <PopoverTrigger
        data-testid="save-as-preset-trigger"
        className="mx-1 inline-flex h-7 shrink-0 cursor-pointer select-none items-center whitespace-nowrap px-[7px] font-medium text-[0.8rem] text-foreground"
      >
        {t("presetSaveTriggerShort")}
      </PopoverTrigger>
      <HeaderPanel className="gap-3">
        {/* 構成だけがスクロールし、名前の欄と保存のボタンは常に見える。 */}
        <HeaderPanelScrollArea>
          <PresetInfo
            format={format}
            bowType={bowType}
            distances={[...distances]
              .sort(compareDistancePosition)
              .map((d) => ({
                key: d.id,
                distance: d.distance,
                isMarked: d.is_marked,
                face: lookupTargetFace(targetFaces, d.target_face_id),
                arrowsPerEnd: d.arrows_per_end,
                totalEnds: d.total_ends,
              }))}
          />
        </HeaderPanelScrollArea>
        <PresetNameField
          name={state.name}
          placeholder={generatePresetName(distances)}
          error={shown === "nameTooLong" ? shown : null}
          onChange={(name) => setState((prev) => ({ ...prev, name }))}
        />
        <BusyButton
          type="button"
          busy={noDistances || state.saving}
          spinner={state.saving}
          data-testid="save-as-preset-confirm"
          onClick={() => void save()}
        >
          {t("presetSaveConfirm")}
        </BusyButton>
        {/* 欄に起因しない失敗(保存できなかった、距離がない)は、ボタンの下に示す。 */}
        {shown !== null && shown !== "nameTooLong" && (
          <p className="text-center text-destructive text-sm">
            {t(`presetSaveFailure.${shown}`)}
          </p>
        )}
      </HeaderPanel>
    </Popover>
  );
}

// 名前の欄と、保存のパネルの誤り。
function PresetNameField({
  name,
  placeholder,
  error,
  onChange,
}: {
  name: string;
  placeholder: string;
  error: "nameTooLong" | null;
  onChange: (name: string) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="flex shrink-0 flex-col gap-1">
      <label
        htmlFor="save-as-preset-name"
        className="text-muted-foreground text-xs"
      >
        {t("presetName")}
      </label>
      <Input
        id="save-as-preset-name"
        // 入力欄の固有の幅でパネルを広げず、ほかの中身で決まる幅いっぱいにする。
        className="w-0 min-w-full bg-card"
        data-testid="save-as-preset-name"
        placeholder={placeholder}
        value={name}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={Boolean(error)}
      />
      {error && (
        <p className="text-destructive text-sm">
          {t("presetSaveFailure.nameTooLong", {
            max: String(NAME_MAX_LENGTH),
          })}
        </p>
      )}
    </div>
  );
}
