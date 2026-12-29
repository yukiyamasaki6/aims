import { useTranslations } from "next-intl";
import { Button, cn, Select } from "@/ui";
import { lookupTargetFace, TargetFaceIcon, useDistanceLabel } from "../parts";
import {
  type Distance,
  isSameCondition,
  type RoundState,
  type TargetFaceOption,
} from "../rules";
import { NumberFilter } from "./number-filter";
import type { useAnalysisSelection } from "./use-analysis-selection";
import { useShooterLabel } from "./use-shooter-label";

// 射手の選択欄の「指定なし」の値。射手の番号の文字列と重ならない。
const ALL_SHOOTERS = "all";

// 分析条件の領域の中身。射手(矢に2種類以上の番号があるときだけ)、対象の距離、エンド、射順を置き、選んだ内容はすぐ反映する。
export function AnalysisFilter({
  state,
  targetFaces,
  selection,
}: {
  state: RoundState;
  targetFaces: TargetFaceOption[];
  selection: ReturnType<typeof useAnalysisSelection>;
}) {
  const t = useTranslations("rounds");
  const shooterLabel = useShooterLabel(state.owners);
  const { shooter, shooterNumbers, totalEnds, arrowsPerEnd } = selection;
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
      {shooterNumbers.length >= 2 && (
        <div className="grid grid-cols-2 gap-2">
          <Select
            label={t("analysisShooterLabel")}
            options={[
              { value: ALL_SHOOTERS, label: t("analysisShooterNone") },
              ...shooterNumbers.map((n) => ({
                value: String(n),
                label: shooterLabel(n),
              })),
            ]}
            value={shooter === null ? ALL_SHOOTERS : String(shooter)}
            onChange={(value) =>
              selection.setShooter(
                value === ALL_SHOOTERS ? null : Number(value),
              )
            }
            testId="analysis-shooter"
          />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">
          {t("analysisDistance")}
        </span>
        <fieldset
          aria-label={t("analysisDistance")}
          className="flex flex-wrap gap-2"
        >
          {state.distances.map((d, index) => (
            <DistanceButton
              key={d.id}
              distance={d}
              displayNumber={index + 1}
              format={state.roundConfig.format}
              targetFaces={targetFaces}
              selected={selection.selected}
              onClick={() => selection.toggleDistance(d)}
            />
          ))}
        </fieldset>
      </div>
      {totalEnds > 0 && (
        <>
          <NumberFilter
            label={t("analysisEnd")}
            count={totalEnds}
            values={selection.endNumbers}
            onChange={selection.setEndNumbers}
            testId="analysis-end"
          />
          <NumberFilter
            label={t("analysisShotNumber")}
            count={arrowsPerEnd}
            values={selection.shotNumbers}
            onChange={selection.setShotNumbers}
            testId="analysis-shot-number"
          />
        </>
      )}
    </div>
  );
}

// 対象の距離を選ぶボタン。選択中は灰色、選択中と条件の違う距離は薄くする(押すと、その距離だけを選ぶ)。
function DistanceButton({
  distance,
  displayNumber,
  format,
  targetFaces,
  selected,
  onClick,
}: {
  distance: Distance;
  displayNumber: number;
  format: string;
  targetFaces: TargetFaceOption[];
  selected: readonly Distance[];
  onClick: () => void;
}) {
  const t = useTranslations("rounds");
  const distanceLabel = useDistanceLabel();
  const face = lookupTargetFace(targetFaces, distance.target_face_id);
  const pressed = selected.some((d) => d.id === distance.id);
  const other = selected.some((d) => !isSameCondition(d, distance));
  const label = {
    number: String(displayNumber),
    distance: distanceLabel(distance.distance, distance.is_marked, format),
  };
  return (
    <Button
      type="button"
      variant="outline"
      aria-pressed={pressed}
      data-testid={`analysis-distance-${displayNumber}`}
      onClick={onClick}
      className={cn(
        pressed &&
          "border-foreground/20 bg-foreground/10 hover:bg-foreground/10",
        other && "opacity-40",
      )}
    >
      {face !== "missing" && (
        <TargetFaceIcon
          spots={face.target_face_spots}
          format={format}
          size={20}
        />
      )}
      {face === "missing"
        ? t("analysisDistanceOptionNoFace", {
            number: label.number,
            distance: label.distance,
          })
        : t("analysisDistanceOption", {
            ...label,
            size: t("targetFaceSize", { size: String(face.size) }),
          })}
      {other && <span className="sr-only">{t("analysisOtherCondition")}</span>}
    </Button>
  );
}
