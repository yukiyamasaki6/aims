"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog, Switch } from "@/ui";
import type { DistanceMode } from "../rules";

// 距離の入力方式を切り替える「小計のみ」のオンオフ。オンが小計入力の距離、オフが素点入力の距離である。
// 未入力の距離は、確認せずにすぐ切り替える。記録(矢か小計。小計の0を含む)がある距離は、確認してから切り替え、取り消したら何も変えない。読むだけのときは操作できない。
export function SubtotalOnlyToggle({
  displayNumber,
  mode,
  recorded,
  readOnly,
  onChange,
}: {
  displayNumber: number;
  mode: DistanceMode;
  // 記録がある距離か。
  recorded: boolean;
  readOnly: boolean;
  onChange: (mode: DistanceMode) => void;
}) {
  const t = useTranslations("rounds");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const id = `distance-subtotal-only-${displayNumber}`;
  const next: DistanceMode = mode === "total" ? "shots" : "total";
  return (
    <div className="flex items-center justify-end gap-2">
      <label htmlFor={id} className="text-muted-foreground text-sm">
        {t("subtotalOnly")}
      </label>
      <Switch
        id={id}
        testId={id}
        checked={mode === "total"}
        disabled={readOnly}
        onCheckedChange={() => {
          if (recorded) setConfirmOpen(true);
          else onChange(next);
        }}
      />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={
          next === "total"
            ? t("modeSwitchToTotalTitle")
            : t("modeSwitchToShotsTitle")
        }
        description={
          next === "total"
            ? t("modeSwitchToTotalDescription")
            : t("modeSwitchToShotsDescription")
        }
        confirmLabel={t("modeSwitchConfirm")}
        onConfirm={() => onChange(next)}
      />
    </div>
  );
}
