import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { distanceNumber, summarizeDistance } from "../domain/scorecard-scoring";
import type { Distance, Shot } from "../domain/scorecard-types";
import type { ShotCell } from "../domain/shot-cell";
import type { Pointer } from "../domain/shot-pointer";
import type { SyncOperation } from "../domain/sync-events";
import { lookupTargetFace, type TargetFaceOption } from "../domain/target-face";
import { DistanceEditFields } from "./distance-edit-fields";
import { EndRow } from "./end-row";
import { formatAverage } from "./format-average";
import { DistanceInfo } from "./preset-info";

type DistanceSummary = ReturnType<typeof summarizeDistance>;

// 距離1件分のカード。ヘッダー（トグル）、編集フォーム、小計、エンドの行。
export function DistanceSection({
  distance: d,
  distances,
  shots,
  targetFaces,
  roundFormat,
  roundBowType,
  readOnly,
  editing,
  pointer,
  onToggleEditing,
  onSaved,
  onDeleted,
  enqueue,
  onSelectCell,
}: {
  distance: Distance;
  distances: Distance[];
  shots: Shot[];
  targetFaces: TargetFaceOption[];
  roundFormat: string;
  roundBowType: string;
  // 読むだけ。距離の編集を開けず、マスを指せない。
  readOnly: boolean;
  editing: boolean;
  pointer: Pointer;
  onToggleEditing: () => void;
  onSaved: (updated: Distance) => void;
  onDeleted: () => void;
  enqueue: (operation: SyncOperation) => void;
  onSelectCell: (cell: ShotCell) => void;
}) {
  const displayNumber = distanceNumber(distances, d.id);
  const face = targetFaces.find((f) => f.id === d.target_face_id);

  // end行1件分の描画。最終行だけ小計のsticky境界（下記の内側
  // ラッパー）の外に出すため、共通化して2箇所から呼べるようにする。
  const renderEndRow = (end: number) => (
    <EndRow
      key={end}
      distance={d}
      displayNumber={displayNumber}
      end={end}
      shots={shots}
      targetFace={face}
      readOnly={readOnly}
      pointer={pointer}
      onSelectCell={onSelectCell}
    />
  );

  return (
    <div
      data-testid={`distance-summary-${displayNumber}`}
      data-distance-card
      className="rounded-xl border bg-card text-card-foreground shadow-sm"
    >
      {/* 小計のsticky境界（position: stickyの直接の親）を最終行の
      手前までにするため、トグル・編集・小計・最終行以外の
      end行をこの内側ラッパーにまとめる。これにより、最終行は
      この親の外（下記の兄弟div）に置かれ、小計はこの親の下端
      ＝最終行の手前でstickyが自然に外れる。 */}
      <div>
        <DistanceToggle
          distance={d}
          displayNumber={displayNumber}
          roundFormat={roundFormat}
          targetFaces={targetFaces}
          onToggle={readOnly ? undefined : onToggleEditing}
        />
        {editing && (
          <DistanceEditFields
            distance={d}
            displayNumber={displayNumber}
            shots={shots.filter((s) => s.distance_id === d.id)}
            targetFaces={targetFaces}
            roundFormat={roundFormat}
            roundBowType={roundBowType}
            onSaved={onSaved}
            onDeleted={onDeleted}
            onOpenChange={onToggleEditing}
            enqueue={enqueue}
          />
        )}
        <DistanceSubtotalBar
          displayNumber={displayNumber}
          summary={summarizeDistance(d.id, face, shots)}
        />
        {d.total_ends > 1 && (
          <div className="divide-y">
            {Array.from({ length: d.total_ends - 1 }, (_, i) => i + 1).map(
              (end) => renderEndRow(end),
            )}
          </div>
        )}
      </div>
      {/* 最終行だけを小計のsticky境界の外に出す。border-tは1〜N-1行目との
      間の区切り線(divide-yと同じ線)。1エンドのときは小計のborder-bが
      上の線になるため引かない。行の端に背景を持つ要素が無いため、
      カードの角で切るoverflow-hiddenは付けない(付けるとstickyの基準が変わる)。 */}
      <div className={cn(d.total_ends > 1 && "border-t")}>
        {renderEndRow(d.total_ends)}
      </div>
    </div>
  );
}

// 小計（sticky、z-10）が-mt-3.5でこのボタンの下paddingへ
// 食い込むため、区切り線として持たせるこのborder-bが
// その小計自身の背景に覆われて見えなくならないよう、
// 小計より高いz-indexにしておく（食い込むのは余白部分
// のみで、この線自体は隠れない）。ただし合計バー
// （z-20）より高くしてしまうと、スクロールでこのボタン
// が画面上部を通過する瞬間に合計バー自体を覆ってしまう
// ため、小計(10)＜このボタン(15)＜合計(20)の順にする。
// このカード自体の丸角（rounded-xl）がこのボタンの
// 不透明な背景で隠れないよう、上端もrounded-t-xlで
// 揃える。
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
  // 無いときは、押せない見出しにする。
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

// 常に上（トグルボタンの余っている下paddingの中）に食い込ま
// せておく（-mt-3.5、合計バーの丸みの半径分）。上端は枠線を
// 持たせず、区切り線はトグルボタン側のborder-bが担う。これに
// より通常表示時はトグルボタンの余白に、スクロールで合計バー
// の下に張り付いた時は合計バー自身に、それぞれ自然に隠れる
// ため、「張り付いている時だけ隙間ができない」ための余白が
// どの状態でも無駄な空白に見えない（JS判定不要）。食い込む分
// だけ上のpaddingを増やし、テキストが隠れないようにする。
// この小計の親（この内側ラッパー）が最終行を含まないため、
// 最終行の手前でstickyが自然に外れる。
function DistanceSubtotalBar({
  displayNumber,
  summary,
}: {
  displayNumber: number;
  summary: DistanceSummary;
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
            {t("topScores", {
              firstLabel: summary.topScores.firstLabel,
              firstCount: String(summary.topScores.firstCount),
              secondLabel: summary.topScores.secondLabel,
              secondCount: String(summary.topScores.secondCount),
            })}
          </span>
        )}
      </div>
    </div>
  );
}
