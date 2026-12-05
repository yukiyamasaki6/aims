import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { ringColorFor } from "../domain/ring-color";
import {
  endSubtotal,
  type ScoringTargetFace,
} from "../domain/scorecard-scoring";
import type { Distance, Shot } from "../domain/scorecard-types";
import { isSameCell, type ShotCell, shotAt } from "../domain/shot-cell";
import type { Pointer } from "../domain/shot-pointer";
import { paleTone } from "./color-tone";
import { followRowKey } from "./scroll-to-pointer";

// エンド1行。番号・得点・小計を罫線で区切り、折り返さずに並べる。
// 得点セルは矢数と行の幅に応じて等分し、最小幅を設けない。
export function EndRow({
  distance,
  displayNumber,
  end,
  shots,
  targetFace,
  readOnly,
  pointer,
  onSelectCell,
}: {
  distance: Distance;
  displayNumber: number;
  end: number;
  shots: Shot[];
  targetFace: ScoringTargetFace | undefined;
  // 読むだけ。マスを押せない。
  readOnly: boolean;
  pointer: Pointer;
  onSelectCell: (cell: ShotCell) => void;
}) {
  const endShots = shots.filter(
    (s) => s.distance_id === distance.id && s.end_number === end,
  );
  const subtotal = endSubtotal(endShots);
  const showShooterNumber =
    new Set(shots.map((s) => s.shooter_number)).size > 1;

  return (
    <div
      data-testid={`end-row-${displayNumber}-${end}`}
      data-follow-row={followRowKey(distance.id, end)}
      className="flex items-stretch"
    >
      <div className="flex w-5 shrink-0 items-center justify-center text-muted-foreground text-xs">
        {end}
      </div>
      <div
        className="relative grid min-w-0 flex-1"
        style={{
          gridTemplateColumns: `repeat(${distance.arrows_per_end}, minmax(0, 1fr))`,
        }}
      >
        {Array.from({ length: distance.arrows_per_end }, (_, i) => {
          const cell = {
            distanceId: distance.id,
            endNumber: end,
            shotNumber: i + 1,
          };
          return (
            <CellButton
              key={cell.shotNumber}
              cell={cell}
              testId={`shot-cell-${displayNumber}-${end}-${cell.shotNumber}`}
              shot={shotAt(endShots, cell)}
              showShooterNumber={showShooterNumber}
              pointed={pointer !== null && isSameCell(pointer, cell)}
              targetFace={targetFace}
              disabled={readOnly}
              onSelect={() => onSelectCell(cell)}
            />
          );
        })}
      </div>
      <div
        data-testid={`end-subtotal-${displayNumber}-${end}`}
        className="flex w-8 shrink-0 items-center justify-center border-l text-muted-foreground text-base"
      >
        {subtotal ?? ""}
      </div>
    </div>
  );
}

// マス1つ。セル全体を押せる範囲とし、未入力の番号は読み上げの名前だけで伝える。
function CellButton({
  cell,
  testId,
  shot,
  showShooterNumber,
  pointed,
  targetFace,
  disabled,
  onSelect,
}: {
  cell: ShotCell;
  testId: string;
  shot: Shot | undefined;
  showShooterNumber: boolean;
  pointed: boolean;
  targetFace: ScoringTargetFace | undefined;
  disabled: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("rounds");
  const color = shot
    ? paleTone(ringColorFor(targetFace, shot.score_str))
    : undefined;
  return (
    <button
      type="button"
      data-testid={testId}
      data-ring={pointed ? "cell" : undefined}
      data-empty={shot ? undefined : "true"}
      aria-pressed={pointed}
      aria-label={
        shot ? undefined : t("emptyCell", { number: String(cell.shotNumber) })
      }
      disabled={disabled}
      onClick={onSelect}
      className="group relative flex h-10 min-w-0 border-l"
    >
      <span
        className={cn(
          // 得点色をstyleで直接指定するため、hover:bg-muted等のクラスは
          // 常にそのstyleに上書きされて効かない（テンキーと同じ問題、
          // issue #155）。明暗どちらの背景色でも均一に視認できる
          // グレー半透明のオーバーレイをinset box-shadowで重ねて
          // ホバー/押下の視覚フィードバックとする。不透明度は
          // Material Designのstate layerの目安（hover 8%/pressed
          // 12%）に合わせる（issue #286で他の対話的要素も含めて
          // 同じ基準に揃える予定）。
          "flex h-full w-full items-center justify-center rounded-none text-base font-medium transition-shadow",
          !disabled &&
            "group-hover:shadow-[inset_0_0_0_999px_rgba(128,128,128,0.08)] group-active:shadow-[inset_0_0_0_999px_rgba(128,128,128,0.12)]",
        )}
        style={
          color ? { backgroundColor: color.bg, color: color.fg } : undefined
        }
      >
        {shot?.score_str}
      </span>
      {showShooterNumber && shot && (
        <ShooterNumberBadge number={shot.shooter_number} disabled={disabled} />
      )}
      {pointed && (
        <span className="pointer-events-none absolute inset-y-0 right-0 left-0 outline-2 outline-primary -outline-offset-2" />
      )}
    </button>
  );
}

// Geistの12px・等幅数字を4倍解像度で測り、上・右・円弧の字面余白を揃える。
function ShooterNumberBadge({
  number,
  disabled,
}: {
  number: number;
  disabled: boolean;
}) {
  const t = useTranslations("rounds");
  const top = -1.25;
  const right = number === 1 ? 1.5 : number === 4 ? 2.5 : 2;
  const translateX = number === 3 || number === 4 ? -0.5 : -0.25;
  const translateY = number === 3 ? 0.5 : number === 2 ? 0 : 0.25;
  return (
    <span className="pointer-events-none absolute inset-y-0 right-0 left-0 overflow-hidden">
      <span className="absolute top-0 right-0 size-[1.03125rem] rounded-bl-full bg-card text-muted-foreground text-xs font-normal tabular-nums">
        <span
          aria-hidden="true"
          className="absolute"
          style={{
            top: `${top / 12}em`,
            right: `${right / 12}em`,
            transform: `translate(${translateX / 12}em, ${translateY / 12}em)`,
          }}
        >
          {number}
        </span>
        <span className="sr-only">
          {t("shooterLabel", { number: String(number) })}
        </span>
        {!disabled && (
          <span className="absolute inset-0 rounded-bl-full transition-colors group-hover:bg-[rgba(128,128,128,0.08)] group-active:bg-[rgba(128,128,128,0.12)]" />
        )}
      </span>
    </span>
  );
}
