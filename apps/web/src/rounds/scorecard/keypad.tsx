"use client";

import { ChevronDown, Redo, Undo, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button, cn, Select } from "@/ui";
import { useOwnerName } from "../membership";
import {
  type Distance,
  type RoundOwner,
  type ScoringTargetFace,
  SHOOTER_NUMBERS,
  scoreKeysFor,
} from "../rules";
import { contrastText } from "./score-colors";
import type { KeypadLayout } from "./use-keypad";
import type { ShotInput } from "./use-shot-input";

// テンキーの中身。戻す・進む・クリアの行と、指しているマスの距離の的の点数のキー。
export function KeypadButtons({
  keypadDistance,
  targetFaces,
  input,
}: {
  keypadDistance: Distance;
  targetFaces: readonly ScoringTargetFace[];
  input: ShotInput;
}) {
  const t = useTranslations("rounds");
  const targetFace = targetFaces.find(
    (f) => f.id === keypadDistance.target_face_id,
  );
  return (
    <>
      <div className="grid grid-cols-4 gap-2">
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="col-span-2 h-12"
          disabled={!input.canUndo}
          data-testid="score-button-undo"
          aria-label={t("keypadUndo")}
          onClick={input.undo}
        >
          <Undo />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12"
          disabled={!input.canRedo}
          data-testid="score-button-redo"
          aria-label={t("keypadRedo")}
          onClick={input.redo}
        >
          <Redo />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 text-lg"
          disabled={!input.clearable}
          data-testid="score-button-clear"
          aria-label={t("keypadClear")}
          onClick={input.clear}
        >
          {t("keypadClearKey")}
        </Button>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {scoreKeysFor(targetFace).map((key) => (
          <Button
            key={key.scoreStr}
            type="button"
            variant="outline"
            size="lg"
            data-testid={`score-button-${key.scoreStr}`}
            onClick={() => input.score(key.scoreStr, key.scoreInt)}
            // 背景色を直接指定するため、ホバーと押下の変化は、背景の明暗によらず見える灰色の半透明を内側の影で重ねて示す。
            // キーは彩度の高いベタ色なので、マスより強い不透明度にする。高さと文字は、押しやすさのため大きめにする。
            className="h-12 text-lg transition-shadow hover:shadow-[inset_0_0_0_999px_rgba(128,128,128,0.25)] active:shadow-[inset_0_0_0_999px_rgba(128,128,128,0.35)]"
            style={{
              backgroundColor: key.color,
              color: contrastText(key.color),
            }}
          >
            {key.scoreStr}
          </Button>
        ))}
      </div>
    </>
  );
}

// 記録する射手の選択欄。テンキーのすぐ上の行の、格納ボタンの左に置く。見出しは出さず、読み上げの名前だけを持つ。
// 一覧の一番下の「射手を登録」は操作で、射手の選択とマスの矢を変えない。
export function ShooterSelect({
  owners,
  input,
  onManage,
}: {
  owners: readonly RoundOwner[];
  input: ShotInput;
  onManage: () => void;
}) {
  const t = useTranslations("rounds");
  const nameOf = useOwnerName();
  const options = SHOOTER_NUMBERS.map((shooterNumber) => {
    const number = String(shooterNumber);
    const name = nameOf(owners.find((o) => o.shooter_number === shooterNumber));
    return {
      value: number,
      label:
        name === ""
          ? t("shooterLabel", { number })
          : t("shooterLabelNamed", { number, name }),
    };
  });
  return (
    <Select
      label={t("shooterSelectLabel")}
      labelHidden
      className="flex-1"
      options={options}
      value={String(input.currentShooter)}
      onChange={(next) => input.changeShooter(Number(next))}
      testId="shooter-select"
      action={{ label: t("shooterManage"), onSelect: onManage }}
    />
  );
}

// テンキーのすぐ上の行。点数のキーと同じ4列の格子で、左の3列に射手の選択欄、右端に格納ボタンを置く。読み上げの名前は向きによらない。
function KeypadTopRow({
  shooterSelect,
  closeTestId,
  onClose,
  closeIcon,
}: {
  shooterSelect: ReactNode;
  closeTestId: string;
  onClose: () => void;
  closeIcon: ReactNode;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="grid grid-cols-4 gap-2">
      <div className="col-span-3 flex">{shooterSelect}</div>
      <button
        type="button"
        data-testid={closeTestId}
        onClick={onClose}
        aria-label={t("keypadClose")}
        className="col-start-4 flex h-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground active:bg-muted"
      >
        {closeIcon}
      </button>
    </div>
  );
}

// 横向きの側パネル。閉じても描いたまま、幅0で見えず、操作もTabの移動の対象にもならない(再び開くのは、マスを押す側)。
export function KeypadPanel({
  open,
  onClose,
  shooterSelect,
  children,
}: {
  open: boolean;
  onClose: () => void;
  shooterSelect: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-testid="keypad-panel"
      className={cn(
        // 本文との比がおよそ3:2になるよう、画面の幅の40%にする。
        "z-30 h-full shrink-0 overflow-hidden bg-card text-card-foreground transition-[width,visibility]",
        open ? "w-2/5 border-l" : "invisible w-0",
      )}
    >
      {/* 中身は開いたときの外枠と同じ幅に固定し、右端に寄せて外枠で切り取る。高さが足りないときは上から並べてスクロールできるよう、余白で中央に置く。 */}
      <div className="ml-auto flex h-full w-[calc(40cqw-1px)] shrink-0 flex-col">
        <div className="flex flex-1 flex-col overflow-y-auto p-4">
          <div className="my-auto flex flex-col gap-2">
            <KeypadTopRow
              shooterSelect={shooterSelect}
              closeTestId="keypad-panel-close"
              onClose={onClose}
              closeIcon={<X className="size-5" />}
            />
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

// 完了の帯と縦向きのテンキーを、スクロール領域の外の下端の1つの枠に入れる。
// 帯は枠の下端に置き、テンキーは帯の上に重ねる。縦向きのテンキーを開く間は枠の高さをテンキーの高さにし、格納するときはスライドと同じ200msで戻す。
// テンキーは常に描き、開閉は位置と`visibility`の変化だけで行う。上端の線と影が見えるよう、枠の上へ12px広げた切り抜きの枠に入れる。
export function BottomFrame({
  keypad,
  onClose,
  completeBar,
  shooterSelect,
  children,
}: {
  keypad: KeypadLayout;
  onClose: () => void;
  completeBar: ReactNode;
  shooterSelect: ReactNode;
  children: ReactNode;
}) {
  const { isLandscape, keypadOpen, keypadHeight } = keypad;
  return (
    <div
      data-testid="bottom-frame"
      className={cn(
        "pointer-events-none relative z-30 flex shrink-0 flex-col justify-end",
        !keypadOpen && "transition-[min-height] duration-200",
      )}
      style={{ minHeight: !isLandscape && keypadOpen ? keypadHeight : 0 }}
    >
      <div className="pointer-events-auto">{completeBar}</div>
      {!isLandscape && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 -top-3 overflow-clip">
          <div
            ref={keypad.setKeypadNode}
            className={cn(
              "pointer-events-auto absolute inset-x-0 bottom-0 z-30 border-t-2 border-foreground/20 bg-card shadow-[0_-4px_6px_-1px_rgb(0_0_0/0.1),0_-2px_4px_-2px_rgb(0_0_0/0.1)] transition-[transform,translate,visibility] duration-200",
              // 格納中のキーは、動きの終わりまで見えて押せ、終わりに見えなくなる。
              keypadOpen ? "translate-y-0" : "invisible translate-y-full",
            )}
          >
            <div className="mx-auto flex max-w-xl flex-col gap-2 px-4 pt-2 pb-4">
              <KeypadTopRow
                shooterSelect={shooterSelect}
                closeTestId="keypad-toggle"
                onClose={onClose}
                closeIcon={<ChevronDown className="size-6" />}
              />
              {children}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
