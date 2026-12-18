import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@/ui";
import { DistanceInfo, lookupTargetFace } from "../parts";
import {
  type Distance,
  type DistanceMode,
  endSubtotal,
  type ScoreSummary,
  type ScoringTargetFace,
  type Shot,
  type ShotCell,
  shotAt,
  summarizeDistance,
  type TargetFaceOption,
  validateTotalInput,
} from "../rules";
import { CountField } from "./count-field";
import type { Pointer } from "./pointer";
import { formatAverage, paleTone, ringColorFor } from "./score-colors";
import { followRowKey } from "./scroll-to-pointer";
import { SubtotalOnlyToggle } from "./subtotal-only-toggle";

// 距離1つのカード。カードの外の右上に入力方式の切り替えを置き、カードに見出し(押すと編集を開く)、小計、エンドの行を置く。小計入力の距離は、エンドの行を置かず、小計の帯に小計の欄を置く。
export function DistanceCard({
  distance: d,
  displayNumber,
  shots,
  targetFaces,
  roundFormat,
  readOnly,
  showShooterNumber,
  pointer,
  onOpenEditing,
  onSelectCell,
  onCommitTotal,
  onChangeMode,
}: {
  distance: Distance;
  // 画面に並ぶ順での距離の番号(1始まり)。テストの目印に使う。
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
  onOpenEditing: () => void;
  onSelectCell: (cell: ShotCell) => void;
  onCommitTotal: (total: number) => void;
  onChangeMode: (mode: DistanceMode) => void;
}) {
  const t = useTranslations("rounds");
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
      endShots={byEnd.get(end) ?? []}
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

  // 小計のみの距離は、エンドの行の代わりに、小計の帯の中央に小計の欄を置く。
  const totalField = d.mode === "total" && (
    <CountField
      id={`distance-total-${displayNumber}`}
      label={t("distanceTotal")}
      value={d.total}
      validate={(raw) => validateTotalInput(raw, d, targetFaces)}
      disabled={readOnly}
      onCommit={onCommitTotal}
    />
  );
  return (
    <div className="flex flex-col gap-1">
      {/* 入力方式の切り替えは、カードの外の右上に置く。 */}
      <SubtotalOnlyToggle
        displayNumber={displayNumber}
        mode={d.mode}
        recorded={byEnd.size > 0 || d.total !== null}
        readOnly={readOnly}
        onChange={onChangeMode}
      />
      <div
        data-testid={`distance-summary-${displayNumber}`}
        data-distance-card
        className="rounded-xl border bg-card text-card-foreground shadow-sm"
      >
        {/* 小計の張り付きの範囲(直接の親)を最終行の手前までにするため、最終行以外をこの内側にまとめる。 */}
        <div>
          <DistanceHeader
            distance={d}
            displayNumber={displayNumber}
            roundFormat={roundFormat}
            targetFaces={targetFaces}
            onOpen={readOnly ? undefined : onOpenEditing}
          />
          <DistanceSubtotalBar
            displayNumber={displayNumber}
            summary={summarizeDistance(d, face, shots)}
            totalField={totalField}
          />
          {d.mode === "shots" && d.total_ends > 1 && (
            <div className="divide-y">
              {Array.from({ length: d.total_ends - 1 }, (_, i) =>
                renderEndRow(i + 1),
              )}
            </div>
          )}
        </div>
        {/* 最終行だけを小計の張り付きの範囲の外に置く。1エンドのときは、小計の下の線が区切りになる。 */}
        {d.mode === "shots" && (
          <div className={cn(d.total_ends > 1 && "border-t")}>
            {renderEndRow(d.total_ends)}
          </div>
        )}
      </div>
    </div>
  );
}

// 距離の見出し。読むだけのときは押せない。小計(z-10)が下の余白へ食い込むので、区切り線が隠れないよう小計より上に、スクロールで合計(z-20)を覆わないよう合計より下に重ねる。
function DistanceHeader({
  distance: d,
  displayNumber,
  roundFormat,
  targetFaces,
  onOpen,
}: {
  distance: Distance;
  displayNumber: number;
  roundFormat: string;
  targetFaces: TargetFaceOption[];
  onOpen: (() => void) | undefined;
}) {
  const testId = `distance-config-toggle-${displayNumber}`;
  const className =
    "relative z-[15] flex w-full items-center gap-1 rounded-t-xl border-b bg-card px-3 py-2 text-left text-sm";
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
  if (!onOpen) {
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
      onClick={onOpen}
      className={className}
    >
      {info}
      <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// 距離の小計。見出しの下の余白へ食い込ませ、スクロールでは合計の下に張り付く。
// 小計のみの距離は、中央の列に小計の値の代わりに小計の欄(`totalField`)を置き、欄の幅に合わせて中央の列を広げ、平均を欄に対して上下中央にそろえる(最高点数は集計しないので右の列は空く)。
// 帯がカードの下端になるので、下の線を引かず、角を丸める。
function DistanceSubtotalBar({
  displayNumber,
  summary,
  totalField,
}: {
  displayNumber: number;
  summary: ScoreSummary;
  totalField: ReactNode;
}) {
  const t = useTranslations("rounds");
  return (
    <div
      data-sticky-inset
      className={cn(
        "-mt-3.5 sticky top-8 z-10 grid gap-2 text-center bg-card px-3 pt-6 pb-2 text-xs",
        totalField
          ? "grid-cols-[1fr_auto_1fr] items-center rounded-b-xl"
          : "grid-cols-3 items-baseline border-b",
      )}
    >
      <span className="break-keep text-sm font-semibold">
        {t("scoreAverage", { average: formatAverage(summary.average) })}
      </span>
      {totalField || (
        <span className="break-keep text-sm font-semibold">
          {t("distanceSubtotal", { total: String(summary.total) })}
        </span>
      )}
      <div>
        {summary.topScores && (
          <span
            data-testid={`distance-top-scores-${displayNumber}`}
            className="text-sm font-semibold"
          >
            <TopScores summary={summary.topScores} />
          </span>
        )}
      </div>
    </div>
  );
}

// 最高点数とX数(または次点数)の本数。2つは空白で分け、折り返すときは2つの間で折り返す(それぞれの中では折り返さない)。
export function TopScores({
  summary,
}: {
  summary: NonNullable<ScoreSummary["topScores"]>;
}) {
  const t = useTranslations("rounds");
  return (
    <>
      <span className="mx-1 inline-block whitespace-nowrap">
        {t("topScore", {
          label: summary.firstLabel,
          count: String(summary.firstCount),
        })}
      </span>{" "}
      <span className="mx-1 inline-block whitespace-nowrap">
        {t("topScore", {
          label: summary.secondLabel,
          count: String(summary.secondCount),
        })}
      </span>
    </>
  );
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

// エンド1行。番号・得点・小計を罫線で区切り、折り返さずに並べる。得点のマスは射数と行の幅に応じて等分する。
function EndRow({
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
}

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
