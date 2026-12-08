"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  type HistoryDistanceRow,
  historyDistanceDraftOf,
  historyDistanceRowOf,
} from "../domain/history-view-state";
import {
  TargetFaceSelection,
  type TargetFilter,
  useSavedTargetFaces,
} from "./history-target-selection";

// ダイアログの用途。追加(ラウンド構成)は「追加」、選択(距離単位)は「決定」、編集は「保存」と「削除」で確定する。
export type HistoryDistanceDialogMode = "add" | "select" | "edit";

const TEST_ID = "history-distance-dialog";

// 確定のボタン。編集のときは、その左に「削除」を置く(確認はない。距離単位では指定を外す操作)。
function DistanceActions({
  mode,
  onConfirm,
  onDelete,
}: {
  mode: HistoryDistanceDialogMode;
  onConfirm: () => void;
  onDelete?: () => void;
}) {
  const t = useTranslations("rounds");
  const confirmLabel = {
    add: t("historyDistanceAdd"),
    select: t("historyDistanceDecide"),
    edit: t("confirm"),
  }[mode];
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
        {confirmLabel}
      </Button>
    </div>
  );
}

// 距離のダイアログの中身。開くたびに作り直し、入力の文字と的は自身が持つ。確定のボタンで検証し、正しければ確定して閉じ、不正なら閉じずに欄の下にエラーを出す(次に押すまで更新しない)。
function DistanceForm({
  mode,
  row,
  filter,
  onConfirm,
  onDelete,
  onClose,
}: {
  mode: HistoryDistanceDialogMode;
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
        mode={mode}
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

// 距離のダイアログ。トリガー(追加・選択のボタン、または距離の要約)を押すと、入れ子の`Dialog`で距離と的を入力する。Esc・外側のタップで閉じると入力は破棄され、呼び出し側の値は変わらない。
export function HistoryDistanceDialog({
  mode,
  row,
  filter,
  trigger,
  triggerTestId,
  triggerClassName,
  onConfirm,
  onDelete,
}: {
  mode: HistoryDistanceDialogMode;
  row: HistoryDistanceRow | null;
  filter: TargetFilter;
  trigger: ReactNode;
  triggerTestId: string;
  triggerClassName: string;
  onConfirm: (row: HistoryDistanceRow) => void;
  // 編集のときだけ渡す(追加・選択には削除がない)。
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger data-testid={triggerTestId} className={triggerClassName}>
        {trigger}
      </DialogTrigger>
      <DialogContent nested>
        <DistanceForm
          mode={mode}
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
