"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { memo, type ReactNode } from "react";
import { cn } from "@/ui";
import { DistanceInfo } from "../parts";
import {
  type Distance,
  endSubtotal,
  lookupTargetFace,
  type ScoreSummary,
  type ScoringTargetFace,
  type Shot,
  type ShotCell,
  shotAt,
  summarizeDistance,
  type TargetFaceOption,
} from "../rules";
import type { Pointer } from "./pointer";
import { formatAverage, paleTone, ringColorFor } from "./score-colors";
import { followRowKey } from "./scroll-to-pointer";

const NO_SHOTS: Shot[] = [];

// 距離1つのカード。見出し(押すと編集を開く)、編集のダイアログ、小計、エンドの行。
// エンドの行は、行の内容(矢、指しているマス)が変わったときだけ描き直す(最大の構成でも、1本の入力で全ての行を描き直さない)。
export function DistanceCard({
  distance: d,
  displayNumber,
  shots,
  targetFaces,
  roundFormat,
  readOnly,
  showShooterNumber,
  pointer,
  onToggleEditing,
  onSelectCell,
  editor,
}: {
  distance: Distance;
  // 画面に並ぶ順での距離の番号(1始まり)。テストの目印と要素のidに使う。
  displayNumber: number;
  // ラウンドの全ての矢。
  shots: readonly Shot[];
  targetFaces: TargetFaceOption[];
  roundFormat: string;
  // 読むだけ。距離の編集を開けず、マスを押せない。
  readOnly: boolean;
  // 記録済みのマスに射手の番号を添えるか(ラウンド全体の矢の射手が2種類以上)。
  showShooterNumber: boolean;
  pointer: Pointer;
  onToggleEditing: () => void;
  onSelectCell: (cell: ShotCell) => void;
  // 開いている編集のダイアログ。
  editor: ReactNode;
}) {
  const face = targetFaces.find((f) => f.id === d.target_face_id);
  const byEnd = new Map<number, Shot[]>();
  for (const shot of shots) {
    if (shot.distance_id !== d.id) continue;
    const row = byEnd.get(shot.end_number);
    if (row) row.push(shot);
    else byEnd.set(shot.end_number, [shot]);
  }
  const renderEndRow = (end: number) => (
    <EndRow
      key={end}
      distance={d}
      displayNumber={displayNumber}
      end={end}
      endShots={byEnd.get(end) ?? NO_SHOTS}
      targetFace={face}
      readOnly={readOnly}
      showShooterNumber={showShooterNumber}
      pointedNumber={
        pointer?.distanceId === d.id && pointer.endNumber === end
          ? pointer.shotNumber
          : null
      }
      onSelectCell={onSelectCell}
    />
  );

  return (
    <div
      data-testid={`distance-summary-${displayNumber}`}
      data-distance-card
      className="rounded-xl border bg-card text-card-foreground shadow-sm"
    >
      {/* 小計の張り付きの範囲(直接の親)を最終行の手前までにするため、最終行以外をこの内側にまとめる。 */}
      <div>
        <DistanceToggle
          distance={d}
          displayNumber={displayNumber}
          roundFormat={roundFormat}
          targetFaces={targetFaces}
          onToggle={readOnly ? undefined : onToggleEditing}
        />
        {editor}
        <DistanceSubtotalBar
          displayNumber={displayNumber}
          summary={summarizeDistance(d.id, face, [...byEnd.values()].flat())}
        />
        {d.total_ends > 1 && (
          <div className="divide-y">
            {Array.from({ length: d.total_ends - 1 }, (_, i) =>
              renderEndRow(i + 1),
            )}
          </div>
        )}
      </div>
      {/* 最終行だけを小計の張り付きの範囲の外に置く。1エンドのときは、小計の下の線が区切りになる。 */}
      <div className={cn(d.total_ends > 1 && "border-t")}>
        {renderEndRow(d.total_ends)}
      </div>
    </div>
  );
}

// 距離の見出し。読むだけのときは押せない。小計(z-10)が下の余白へ食い込むので、区切り線が隠れないよう小計より上に、スクロールで合計(z-20)を覆わないよう合計より下に重ねる。
function DistanceToggle({
  distance: d,
  displayNumber,
  roundFormat,
  targetFaces,
  onToggle,
}: {
  distance: Distance;
  displayNumber: number;
  roundFormat: string;
  targetFaces: TargetFaceOption[];
  onToggle: (() => void) | undefined;
}) {
  const testId = `distance-config-toggle-${displayNumber}`;
  const className =
    "relative z-[15] flex w-full items-center gap-1 rounded-t-xl border-b bg-card px-3 py-2 text-left text-muted-foreground text-sm";
  const info = (
    <DistanceInfo
      distance={d.distance}
      isMarked={d.is_marked}
      format={roundFormat}
      face={lookupTargetFace(targetFaces, d.target_face_id)}
      arrowsPerEnd={d.arrows_per_end}
      totalEnds={d.total_ends}
    />
  );
  if (!onToggle) {
    return (
      <div data-testid={testId} className={className}>
        {info}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onToggle}
      className={className}
    >
      {info}
      <ChevronRight className="ml-auto size-4 shrink-0" />
    </button>
  );
}

// 距離の小計。見出しの下の余白へ食い込ませ、スクロールでは合計の下に張り付く。
function DistanceSubtotalBar({
  displayNumber,
  summary,
}: {
  displayNumber: number;
  summary: ScoreSummary;
}) {
  const t = useTranslations("rounds");
  return (
    <div
      data-sticky-inset
      className="-mt-3.5 sticky top-8 z-10 grid grid-cols-3 items-baseline gap-2 text-center border-b bg-card px-3 pt-6 pb-2 text-muted-foreground text-xs"
    >
      <span className="text-foreground text-sm font-semibold">
        {t("scoreAverage", { average: formatAverage(summary.average) })}
      </span>
      <span className="text-foreground text-sm font-semibold">
        {t("distanceSubtotal", { total: String(summary.total) })}
      </span>
      <div>
        {summary.topScores && (
          <span data-testid={`distance-top-scores-${displayNumber}`}>
            <TopScores summary={summary.topScores} />
          </span>
        )}
      </div>
    </div>
  );
}

// 最高点数とX数(または次点数)の本数。
export function TopScores({
  summary,
}: {
  summary: NonNullable<ScoreSummary["topScores"]>;
}) {
  const t = useTranslations("rounds");
  return t("topScores", {
    firstLabel: summary.firstLabel,
    firstCount: String(summary.firstCount),
    secondLabel: summary.secondLabel,
    secondCount: String(summary.secondCount),
  });
}

type EndRowProps = {
  distance: Distance;
  displayNumber: number;
  end: number;
  // このエンドの矢。
  endShots: Shot[];
  targetFace: ScoringTargetFace | undefined;
  readOnly: boolean;
  showShooterNumber: boolean;
  // このエンドで指しているマスの番号。指していなければnull。
  pointedNumber: number | null;
  onSelectCell: (cell: ShotCell) => void;
};

function sameShots(a: Shot[], b: Shot[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (shot, i) =>
        shot.shot_number === b[i].shot_number &&
        shot.score_str === b[i].score_str &&
        shot.shooter_number === b[i].shooter_number,
    )
  );
}

// 行の内容が同じなら描き直さない。矢は、行ごとに作り直される配列なので、値で比べる。
function sameRow(a: EndRowProps, b: EndRowProps): boolean {
  return (
    a.distance.id === b.distance.id &&
    a.distance.arrows_per_end === b.distance.arrows_per_end &&
    a.displayNumber === b.displayNumber &&
    a.end === b.end &&
    a.targetFace === b.targetFace &&
    a.readOnly === b.readOnly &&
    a.showShooterNumber === b.showShooterNumber &&
    a.pointedNumber === b.pointedNumber &&
    a.onSelectCell === b.onSelectCell &&
    sameShots(a.endShots, b.endShots)
  );
}

// エンド1行。番号・得点・小計を罫線で区切り、折り返さずに並べる。得点のマスは射数と行の幅に応じて等分する。
const EndRow = memo(function EndRow({
  distance,
  displayNumber,
  end,
  endShots,
  targetFace,
  readOnly,
  showShooterNumber,
  pointedNumber,
  onSelectCell,
}: EndRowProps) {
  const subtotal = endSubtotal(endShots);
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
              testId={`shot-cell-${displayNumber}-${end}-${cell.shotNumber}`}
              shot={shotAt(endShots, cell)}
              showShooterNumber={showShooterNumber}
              pointed={pointedNumber === cell.shotNumber}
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
}, sameRow);

// マス1つ。セル全体を押せる範囲とする。
function CellButton({
  testId,
  shot,
  showShooterNumber,
  pointed,
  targetFace,
  disabled,
  onSelect,
}: {
  testId: string;
  shot: Shot | undefined;
  showShooterNumber: boolean;
  pointed: boolean;
  targetFace: ScoringTargetFace | undefined;
  disabled: boolean;
  onSelect: () => void;
}) {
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
      disabled={disabled}
      onClick={onSelect}
      className="group relative flex h-10 min-w-0 border-l"
    >
      <span
        className={cn(
          // 得点の色を直接指定するため、ホバーと押下の変化は、灰色の半透明を内側の影で重ねて示す(hover 8%、pressed 12%)。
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

// マスの右上の射手の番号。12pxの等幅数字の字面の余白を、番号ごとの位置の補正で揃える。
function ShooterNumberBadge({
  number,
  disabled,
}: {
  number: number;
  disabled: boolean;
}) {
  const right = number === 1 ? 1.5 : number === 4 ? 2.5 : 2;
  const translateX = number === 3 || number === 4 ? -0.5 : -0.25;
  const translateY = number === 3 ? 0.5 : number === 2 ? 0 : 0.25;
  return (
    <span className="pointer-events-none absolute inset-y-0 right-0 left-0 overflow-hidden">
      <span className="absolute top-0 right-0 size-4 rounded-bl-full bg-card text-muted-foreground text-xs font-normal tabular-nums">
        <span
          className="absolute"
          style={{
            top: `${-1.25 / 12}em`,
            right: `${right / 12}em`,
            transform: `translate(${translateX / 12}em, ${translateY / 12}em)`,
          }}
        >
          {number}
        </span>
        {!disabled && (
          <span className="absolute inset-0 rounded-bl-full transition-colors group-hover:bg-[rgba(128,128,128,0.08)] group-active:bg-[rgba(128,128,128,0.12)]" />
        )}
      </span>
    </span>
  );
}
