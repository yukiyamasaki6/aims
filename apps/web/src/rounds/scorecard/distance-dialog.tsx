"use client";

import { useTranslations } from "next-intl";
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useState,
} from "react";
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  Input,
  Select,
} from "@/ui";
import { TargetFacePicker } from "../parts";
import {
  DISTANCE_LIMITS,
  type Distance,
  type DistanceConfigErrors,
  type DistanceDraft,
  type Shot,
  type TargetFaceOption,
  validateDistanceDraft,
} from "../rules";

// 距離1つの編集のダイアログ。開くたびに作られ、下書きと起点(開いたときの値)を、閉じるまで`distance`の変化で書き換えない。
// 保存は起点との差だけを渡す(開いている間に届いた他の端末の変更を、変えていない項目の古い値で戻さない)。
export function DistanceDialog({
  distance,
  displayNumber,
  shots,
  targetFaces,
  roundFormat,
  roundBowType,
  onSave,
  onDelete,
  onClose,
}: {
  distance: Distance;
  displayNumber: number;
  // この距離の矢。
  shots: Shot[];
  targetFaces: TargetFaceOption[];
  roundFormat: string;
  roundBowType: string;
  // 検証した値で保存する。`origin`は開いたときの値。
  onSave: (origin: Distance, saved: Distance) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  const [origin] = useState(distance);
  const [draft, setDraft] = useState<DistanceDraft>(distance);
  const [fieldErrors, setFieldErrors] = useState<DistanceConfigErrors>({});

  function save() {
    const validation = validateDistanceDraft(draft, origin, shots, targetFaces);
    if (validation.type === "invalid") {
      setFieldErrors(validation.errors);
      return;
    }
    onSave(origin, validation.distance);
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <div className="flex flex-col gap-3">
          <DistanceRow
            distanceNumber={displayNumber}
            draft={draft}
            setDraft={setDraft}
            fieldErrors={fieldErrors}
            isField={roundFormat === "field"}
          />
          <CountsRow
            distanceNumber={displayNumber}
            draft={draft}
            setDraft={setDraft}
            fieldErrors={fieldErrors}
          />
          <TargetFaceField
            distanceNumber={displayNumber}
            targetFaces={targetFaces}
            selectedId={draft.target_face_id}
            roundFormat={roundFormat}
            roundBowType={roundBowType}
            onSelect={(id) => setDraft((d) => ({ ...d, target_face_id: id }))}
            locked={shots.length > 0}
          />
          <Button
            type="button"
            className="w-full"
            data-testid={`distance-config-save-${displayNumber}`}
            onClick={save}
          >
            {t("confirm")}
          </Button>
          <DeleteDistance
            distanceNumber={displayNumber}
            hasShots={shots.length > 0}
            onDelete={onDelete}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

// 距離を削除するボタン。記録済みの矢がある距離は、確認してから削除する。
function DeleteDistance({
  distanceNumber,
  hasShots,
  onDelete,
}: {
  distanceNumber: number;
  hasShots: boolean;
  onDelete: () => void;
}) {
  const t = useTranslations("rounds");
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <Button
        type="button"
        variant="destructive"
        className="w-full"
        data-testid={`distance-config-delete-${distanceNumber}`}
        onClick={() => (hasShots ? setConfirmOpen(true) : onDelete())}
      >
        {t("distanceDelete")}
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        description={t("distanceDeleteConfirm")}
        onConfirm={onDelete}
        nested
      />
    </div>
  );
}

// 数値の入力欄。空欄はnullとして扱う。誤りの文言は、欄を含む行の下に、行が出す。
function NumberField({
  label,
  slug,
  distanceNumber,
  value,
  max,
  invalid,
  unfitId,
  onChange,
}: {
  label: string;
  slug: string;
  distanceNumber: number;
  value: number | null;
  max: number;
  invalid: boolean;
  // ほかの項目との組で起きる誤りの説明の要素のid。あるとき、項目を誤りとして示し、説明に結ぶ。
  unfitId?: string;
  onChange: (value: number | null) => void;
}) {
  const id = `distance-config-${slug}-${distanceNumber}`;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        max={max}
        aria-describedby={unfitId}
        data-testid={id}
        value={value ?? ""}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number(e.target.value))
        }
        aria-invalid={invalid || unfitId !== undefined}
      />
    </div>
  );
}

// 横に並べる欄の行。誤りの文言は、欄の順に、行の下に幅いっぱいで出す。2つの欄が同じ文言でも、欄ごとに1行ずつ出す。
function FieldRow({
  columns,
  errors,
  children,
}: {
  columns: 1 | 2;
  // 欄の名前と、その欄の誤りの文言。
  errors: readonly (readonly [string, string | undefined])[];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className={columns === 2 ? "grid grid-cols-2 gap-2" : "grid gap-2"}>
        {children}
      </div>
      {errors.map(
        ([field, error]) =>
          error && (
            <p key={field} className="text-destructive text-sm">
              {error}
            </p>
          ),
      )}
    </div>
  );
}

// 検証の誤りの種類を、項目の下に出す文言にする。
function useErrorText() {
  const t = useTranslations("rounds");
  return (
    error: "required" | "notPositiveInteger" | "tooLarge" | undefined,
    max: number,
  ) => {
    if (error === "tooLarge") {
      return t("distanceConfigError.tooLarge", { max: String(max) });
    }
    return error ? t(`distanceConfigError.${error}`) : undefined;
  };
}

type RowProps = {
  distanceNumber: number;
  draft: DistanceDraft;
  setDraft: Dispatch<SetStateAction<DistanceDraft>>;
  fieldErrors: DistanceConfigErrors;
};

// 1行目。フィールドはMarked/Unmarkedと距離の2列、フィールド以外は距離が幅いっぱい。
function DistanceRow({
  distanceNumber,
  draft,
  setDraft,
  fieldErrors,
  isField,
}: RowProps & { isField: boolean }) {
  const t = useTranslations("rounds");
  const errorText = useErrorText();
  return (
    <FieldRow
      columns={isField ? 2 : 1}
      errors={[
        ["distance", errorText(fieldErrors.distance, DISTANCE_LIMITS.distance)],
      ]}
    >
      {isField && (
        <Select
          label={t("distanceMarkedToggle")}
          options={[
            { value: "marked", label: t("distanceMarked") },
            { value: "unmarked", label: t("distanceUnmarked") },
          ]}
          value={draft.is_marked ? "marked" : "unmarked"}
          onChange={(value) =>
            setDraft((d) => ({ ...d, is_marked: value === "marked" }))
          }
          testId={`distance-config-marked-${distanceNumber}`}
        />
      )}
      <NumberField
        label={t("distanceFieldDistance")}
        slug="distance"
        distanceNumber={distanceNumber}
        value={draft.distance}
        max={DISTANCE_LIMITS.distance}
        invalid={fieldErrors.distance !== undefined}
        onChange={(v) => setDraft((d) => ({ ...d, distance: v }))}
      />
    </FieldRow>
  );
}

// 2行目。射数/エンドと総エンド数の2列。記録済みの矢に収まらない理由は、行の下に1つ出し、2つの欄から参照する。
function CountsRow({ distanceNumber, draft, setDraft, fieldErrors }: RowProps) {
  const t = useTranslations("rounds");
  const errorText = useErrorText();
  const unfitId = `distance-config-shots-unfit-${distanceNumber}`;
  const unfitShown = fieldErrors.shotsUnfit !== undefined;
  return (
    <>
      <FieldRow
        columns={2}
        errors={[
          [
            "arrowsPerEnd",
            errorText(fieldErrors.arrowsPerEnd, DISTANCE_LIMITS.arrowsPerEnd),
          ],
          [
            "totalEnds",
            errorText(fieldErrors.totalEnds, DISTANCE_LIMITS.totalEnds),
          ],
        ]}
      >
        <NumberField
          label={t("distanceFieldArrows")}
          slug="arrows"
          distanceNumber={distanceNumber}
          value={draft.arrows_per_end}
          max={DISTANCE_LIMITS.arrowsPerEnd}
          invalid={fieldErrors.arrowsPerEnd !== undefined}
          unfitId={unfitShown ? unfitId : undefined}
          onChange={(v) => setDraft((d) => ({ ...d, arrows_per_end: v }))}
        />
        <NumberField
          label={t("distanceFieldTotalEnds")}
          slug="total-ends"
          distanceNumber={distanceNumber}
          value={draft.total_ends}
          max={DISTANCE_LIMITS.totalEnds}
          invalid={fieldErrors.totalEnds !== undefined}
          unfitId={unfitShown ? unfitId : undefined}
          onChange={(v) => setDraft((d) => ({ ...d, total_ends: v }))}
        />
      </FieldRow>
      {unfitShown && (
        <p
          id={unfitId}
          role="alert"
          data-testid={unfitId}
          className="text-destructive text-sm"
        >
          {t("distanceConfigError.shotsUnfit")}
        </p>
      )}
    </>
  );
}

// 的の欄。記録済みの矢がある距離では変えられず、その理由を薄くした的の上に重ねて常に出す(押下は的へ通す)。
function TargetFaceField({
  distanceNumber,
  targetFaces,
  selectedId,
  roundFormat,
  roundBowType,
  onSelect,
  locked,
}: {
  distanceNumber: number;
  targetFaces: TargetFaceOption[];
  selectedId: string;
  roundFormat: string;
  roundBowType: string;
  onSelect: (id: string) => void;
  locked: boolean;
}) {
  const t = useTranslations("rounds");
  const messageId = `distance-config-target-face-locked-${distanceNumber}`;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-muted-foreground text-xs">
        {t("distanceTargetFace")}
      </span>
      <div className="relative">
        <TargetFacePicker
          targetFaces={targetFaces}
          selectedId={selectedId}
          roundFormat={roundFormat}
          roundBowType={roundBowType}
          onSelect={onSelect}
          locked={locked}
          describedBy={locked ? messageId : undefined}
        />
        {locked && (
          <p
            id={messageId}
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-center font-semibold text-sm [text-shadow:0_0_2px_var(--card),0_0_2px_var(--card),0_0_4px_var(--card)]"
          >
            {t("distanceLocked")}
          </p>
        )}
      </div>
    </div>
  );
}
