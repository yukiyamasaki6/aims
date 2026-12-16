"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { useSavedTargetFaces } from "@/rounds";
import { Button, Dialog, DialogContent, DialogTrigger, Input } from "@/ui";
import {
  TargetFaceSelection,
  type TargetFilter,
} from "./history-target-selection";
import {
  type HistoryDistanceRow,
  historyDistanceDraftOf,
  historyDistanceRowOf,
} from "./input";

const TEST_ID = "history-distance-dialog";

// 確定のボタン(「決定」。追加・選択・編集で同じ)。編集のときは、その左に「削除」を置く(確認はない。距離単位では指定を外す操作)。
function DistanceActions({
  onConfirm,
  onDelete,
}: {
  onConfirm: () => void;
  onDelete?: () => void;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="flex gap-2">
      {onDelete && (
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          data-testid={`${TEST_ID}-delete`}
          onClick={onDelete}
        >
          {t("delete")}
        </Button>
      )}
      <Button
        type="button"
        className="flex-1"
        data-testid={`${TEST_ID}-confirm`}
        onClick={onConfirm}
      >
        {t("historyDistanceDecide")}
      </Button>
    </div>
  );
}

// 距離のダイアログの中身。開くたびに作り直し、入力の文字と的は自身が持つ。確定のボタンで検証し、正しければ確定して閉じ、不正なら閉じずに欄の下にエラーを出す(次に押すまで更新しない)。
function DistanceForm({
  row,
  filter,
  onConfirm,
  onDelete,
  onClose,
}: {
  row: HistoryDistanceRow | null;
  filter: TargetFilter;
  onConfirm: (row: HistoryDistanceRow) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("rounds");
  const targetFaces = useSavedTargetFaces();
  const [draft, setDraft] = useState(() => historyDistanceDraftOf(row));
  const [invalid, setInvalid] = useState(false);
  const distanceId = `${TEST_ID}-distance`;

  function confirm() {
    const next = historyDistanceRowOf(draft);
    if (next === null) return setInvalid(true);
    onConfirm(next);
    onClose();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={distanceId} className="text-muted-foreground text-xs">
          {t("historyFilterDistance")}
        </label>
        <Input
          id={distanceId}
          type="text"
          inputMode="numeric"
          data-testid={distanceId}
          value={draft.distance}
          aria-invalid={invalid}
          onChange={(e) => setDraft({ ...draft, distance: e.target.value })}
        />
        {invalid && (
          <p
            role="alert"
            className="text-destructive text-sm"
            data-testid={`${TEST_ID}-error-distanceInvalid`}
          >
            {t("historyDistanceError")}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label
          htmlFor={`${TEST_ID}-target`}
          className="text-muted-foreground text-xs"
        >
          {t("historyFilterTarget")}
        </label>
        <TargetFaceSelection
          testId={`${TEST_ID}-target`}
          targetFaceId={draft.targetFaceId}
          targetFaces={targetFaces}
          filter={filter}
          onSelect={(targetFaceId) => setDraft({ ...draft, targetFaceId })}
        />
      </div>
      <DistanceActions
        onConfirm={confirm}
        onDelete={
          onDelete &&
          (() => {
            onDelete();
            onClose();
          })
        }
      />
    </div>
  );
}

// 距離のダイアログ。トリガー(追加・選択のボタン、または距離の要約)を押すと、`Dialog`で距離と的を入力する。Esc・外側のタップで閉じると入力は破棄され、呼び出し側の値は変わらない。
export function HistoryDistanceDialog({
  row,
  filter,
  trigger,
  triggerLabel,
  triggerTestId,
  triggerClassName,
  onConfirm,
  onDelete,
}: {
  row: HistoryDistanceRow | null;
  filter: TargetFilter;
  trigger: ReactNode;
  // 見える文字が無い開くボタンの名前。
  triggerLabel?: string;
  triggerTestId: string;
  triggerClassName: string;
  onConfirm: (row: HistoryDistanceRow) => void;
  // 編集のときだけ渡す(追加・選択には削除がない)。
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        aria-label={triggerLabel}
        data-testid={triggerTestId}
        className={triggerClassName}
      >
        {trigger}
      </DialogTrigger>
      <DialogContent>
        <DistanceForm
          row={row}
          filter={filter}
          onConfirm={onConfirm}
          onDelete={onDelete}
          onClose={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
