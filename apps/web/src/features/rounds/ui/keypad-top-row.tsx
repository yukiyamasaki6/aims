import type { ReactNode } from "react";

// テンキーのすぐ上の行。縦向きのシートと横向きのパネルが共有する。
// 点数キーと同じ4列の格子で、左の3列に射手の選択欄、右端の列に格納(閉じる)ボタンを置く。高さは選択欄の高さ(32px)にする。
export function KeypadTopRow({
  shooterSelect,
  closeTestId,
  closeLabel,
  onClose,
  closeIcon,
}: {
  shooterSelect: ReactNode;
  closeTestId: string;
  closeLabel: string;
  onClose: () => void;
  closeIcon: ReactNode;
}) {
  return (
    <div className="grid grid-cols-4 gap-2">
      <div className="col-span-3 flex">{shooterSelect}</div>
      <button
        type="button"
        data-testid={closeTestId}
        onClick={onClose}
        aria-label={closeLabel}
        className="col-start-4 flex h-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground active:bg-muted"
      >
        {closeIcon}
      </button>
    </div>
  );
}
