import { Redo, Target, Undo, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button, cn, Select } from "@/ui";
import { useOwnerName } from "../membership";
import {
  type Distance,
  type RoundOwner,
  SHOOTER_NUMBERS,
  type Shot,
  scoreKeysFor,
  type TargetFaceOption,
} from "../rules";
import { contrastText } from "./score-colors";
import { scoreAtPosition } from "./shot-position";
import { TargetInput, type TargetMark } from "./target-input";
import type { KeypadLayout } from "./use-keypad";
import type { ShotInput } from "./use-shot-input";

// テンキーの中身。最上段と戻す・進む・クリアの行に、テンキー入力では指しているマスの距離の的の点数のキーを続け、的入力ではその的を領域全体に置いて2つの行を重ねる。
export function KeypadButtons({
  topRow,
  keypadDistance,
  targetFaces,
  shots,
  targetInput,
  input,
}: {
  topRow: ReactNode;
  keypadDistance: Distance;
  targetFaces: readonly TargetFaceOption[];
  shots: readonly Shot[];
  targetInput: boolean;
  input: ShotInput;
}) {
  const t = useTranslations("rounds");
  const targetFace = targetFaces.find(
    (f) => f.id === keypadDistance.target_face_id,
  );
  if (targetInput && targetFace) {
    return (
      <TargetInput
        // 的が替わると、開いたときの表示に戻す。
        key={targetFace.id}
        face={targetFace}
        controls={
          <>
            {topRow}
            <EditRow input={input} />
          </>
        }
        marks={marksOf(shots, input)}
        onSelectCell={input.selectCell}
        onPlace={(position) =>
          input.place(scoreAtPosition(targetFace.target_face_spots, position))
        }
      />
    );
  }
  // 最上段と戻す・進む・クリアの行は上端に置き、点数のキーは残りの高さの上下中央に置く(横向きのパネル)。高さが足りなければ点数のキーだけをスクロールする。
  return (
    <>
      <div className={cn(KEYPAD_COLUMN_CLASS, "pt-2")}>
        {topRow}
        <EditRow input={input} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className={cn(KEYPAD_COLUMN_CLASS, "my-auto pt-2 pb-4")}>
          {targetInput ? (
            <p className="text-muted-foreground text-sm">
              {t("targetFaceMissing")}
            </p>
          ) : (
            <ScoreKeys targetFace={targetFace} input={input} />
          )}
        </div>
      </div>
    </>
  );
}

// テンキー入力の中身の列。
const KEYPAD_COLUMN_CLASS = "mx-auto flex w-full max-w-xl flex-col gap-2 px-4";

// 的に描く矢。指しているマスと同じ距離・同じエンドの、着弾位置のある矢である。
function marksOf(shots: readonly Shot[], input: ShotInput): TargetMark[] {
  const { pointer } = input.input;
  if (!pointer) return [];
  return shots.flatMap((shot) =>
    shot.distance_id === pointer.distanceId &&
    shot.end_number === pointer.endNumber &&
    shot.x !== null &&
    shot.y !== null
      ? [
          {
            cell: {
              distanceId: shot.distance_id,
              endNumber: shot.end_number,
              shotNumber: shot.shot_number,
            },
            position: { x: shot.x, y: shot.y },
            pointed: shot.shot_number === pointer.shotNumber,
          },
        ]
      : [],
  );
}

// 戻す・進む・クリアの行。
function EditRow({ input }: { input: ShotInput }) {
  const t = useTranslations("rounds");
  return (
    <div className="grid grid-cols-4 gap-2">
      <ControlCell className="col-span-2">
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 flex-1"
          disabled={!input.canUndo}
          data-testid="score-button-undo"
          aria-label={t("keypadUndo")}
          onClick={input.undo}
        >
          <Undo />
        </Button>
      </ControlCell>
      <ControlCell>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 flex-1"
          disabled={!input.canRedo}
          data-testid="score-button-redo"
          aria-label={t("keypadRedo")}
          onClick={input.redo}
        >
          <Redo />
        </Button>
      </ControlCell>
      <ControlCell>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-12 flex-1 text-lg"
          disabled={!input.clearable}
          data-testid="score-button-clear"
          aria-label={t("keypadClear")}
          onClick={input.clear}
        >
          {t("keypadClearKey")}
        </Button>
      </ControlCell>
    </div>
  );
}

// 最上段と戻す・進む・クリアの行のボタンの下地。テンキーの地(`bg-card`)と同じ色の不透明な下地を敷き、的入力で的の上に重ねても、テンキー入力と同じ見た目にする(背景の無いボタンと、押せないときに薄くなるボタンも、的が透けない)。
function ControlCell({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex rounded-lg bg-card", className)}>{children}</div>
  );
}

// 指しているマスの距離の的の点数のキー。
function ScoreKeys({
  targetFace,
  input,
}: {
  targetFace: TargetFaceOption | undefined;
  input: ShotInput;
}) {
  return (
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

// テンキーの最上段。点数のキーと同じ4列の格子で、左端に入力の切り替え、2・3列目に射手の選択欄、右端に格納ボタンを置く。読み上げの名前は向きによらない。
function KeypadTopRow({
  keypad,
  shooterSelect,
  closeTestId,
  onClose,
  closeIcon,
}: {
  keypad: KeypadLayout;
  shooterSelect: ReactNode;
  closeTestId: string;
  onClose: () => void;
  closeIcon: ReactNode;
}) {
  const t = useTranslations("rounds");
  return (
    <div className="grid grid-cols-4 gap-2">
      <ControlCell>
        <button
          type="button"
          data-testid="keypad-input-toggle"
          onClick={keypad.toggleTargetInput}
          // どちらの入力でも同じ見た目で、押すと切り替わる先の入力を示す(テンキー入力では的、的入力では「123」)。
          aria-label={t(
            keypad.targetInput ? "keypadNumberInput" : "keypadTargetInput",
          )}
          className="flex h-8 flex-1 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground active:bg-muted"
        >
          {keypad.targetInput ? (
            <span aria-hidden="true" className="font-semibold text-sm">
              {t("keypadNumberInputIcon")}
            </span>
          ) : (
            <Target className="size-5" />
          )}
        </button>
      </ControlCell>
      <ControlCell className="col-span-2">{shooterSelect}</ControlCell>
      <ControlCell>
        <button
          type="button"
          data-testid={closeTestId}
          onClick={onClose}
          aria-label={t("keypadClose")}
          className="flex h-8 flex-1 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground active:bg-muted"
        >
          {closeIcon}
        </button>
      </ControlCell>
    </div>
  );
}

// 横向きの側パネル。閉じても描いたまま、幅0で見えず、操作もTabの移動の対象にもならない(再び開くのは、マスを押す側)。
// 的入力では、パネル全体を的の面にする。
export function KeypadPanel({
  keypad,
  onClose,
  shooterSelect,
  children,
}: {
  keypad: KeypadLayout;
  onClose: () => void;
  shooterSelect: ReactNode;
  // 最上段を受け取り、中身を返す。
  children: (topRow: ReactNode) => ReactNode;
}) {
  const topRow = (
    <KeypadTopRow
      keypad={keypad}
      shooterSelect={shooterSelect}
      closeTestId="keypad-panel-close"
      onClose={onClose}
      closeIcon={<X className="size-5" />}
    />
  );
  const open = keypad.keypadOpen;
  return (
    <div
      data-testid="keypad-panel"
      className={cn(
        // 本文との比がおよそ3:2になるよう、画面の幅の40%にする。
        "z-30 h-full shrink-0 overflow-hidden bg-card text-card-foreground transition-[width,visibility] duration-200 motion-reduce:transition-none",
        open ? "w-2/5 border-l" : "invisible w-0",
      )}
    >
      {/* 中身は開いたときの外枠と同じ幅に固定し、右端に寄せて外枠で切り取る。最上段は上端に置き、残りの置き方は中身が決める。 */}
      <div className="ml-auto flex h-full w-[calc(40cqw-1px)] shrink-0 flex-col">
        {children(topRow)}
      </div>
    </div>
  );
}

// 完了の帯と縦向きのテンキーを、スクロール領域の外の下端の1つの枠に入れる。
// 帯は枠の下端に置き、テンキーは帯の上に重ねる。縦向きのテンキーを開く間は枠の高さを、テンキー入力ではテンキーの高さに、的入力では詳細の画面の高さの60%にし、格納するときはスライドと同じ200msで戻す。開閉の時間(200ms)・加速(Tailwindの既定の加速)・「動きを減らす」での無効化は、点数一覧のフィルターと揃える。
// 的入力では、テンキーを枠の高さ全体に広げて全体を的の面にし、最上段を枠の上端に重ねる。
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
  // 最上段を受け取り、中身を返す。
  children: (topRow: ReactNode) => ReactNode;
}) {
  const { isLandscape, keypadOpen, keypadHeight, targetInput } = keypad;
  return (
    <div
      data-testid="bottom-frame"
      className={cn(
        "pointer-events-none relative z-30 flex shrink-0 flex-col justify-end",
        !keypadOpen &&
          "transition-[min-height] duration-200 motion-reduce:transition-none",
      )}
      style={{
        minHeight:
          !isLandscape && keypadOpen ? (targetInput ? "60%" : keypadHeight) : 0,
      }}
    >
      <div className="pointer-events-auto">{completeBar}</div>
      {!isLandscape && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 -top-3 overflow-clip">
          <div
            ref={keypad.setKeypadNode}
            className={cn(
              "pointer-events-auto absolute inset-x-0 bottom-0 z-30 border-t-2 border-foreground/20 bg-card shadow-[0_-4px_6px_-1px_rgb(0_0_0/0.1),0_-2px_4px_-2px_rgb(0_0_0/0.1)] transition-[transform,translate,visibility] duration-200 motion-reduce:transition-none",
              // 格納中のキーは、動きの終わりまで見えて押せ、終わりに見えなくなる。
              keypadOpen ? "translate-y-0" : "invisible translate-y-full",
              // 切り抜きの枠は枠の上へ12px広げてあるので、その分を空けて枠の上端に合わせる。
              targetInput && "top-3",
            )}
          >
            <div className={cn("flex flex-col", targetInput && "h-full")}>
              {children(
                <KeypadTopRow
                  keypad={keypad}
                  shooterSelect={shooterSelect}
                  closeTestId="keypad-toggle"
                  onClose={onClose}
                  closeIcon={<X className="size-5" />}
                />,
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
