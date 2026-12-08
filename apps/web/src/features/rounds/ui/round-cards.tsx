import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { roundPath } from "@/routes";
import { formatCardDate } from "../domain/round-date";
import type { DistanceListItem, RoundListItem } from "../domain/round-list";
import type { RoundOrigin } from "../domain/round-routes";
import {
  BASE_COLUMNS,
  type CardKind,
  type CardWidths,
  type ColumnSelection,
  selectCardColumns,
} from "./card-columns";
import { cardLayout } from "./card-layout";
import {
  DistanceLabel,
  DistanceStrip,
  useDistanceParts,
} from "./distance-strip";
import { useCardFit } from "./use-card-fit";
import { useOptionLabels } from "./use-option-labels";

const { widthPx, lines } = cardLayout;
// 測定の効果の依存になるため、描画のたびに作り直さない定数にする。
const CARD_FONTS = {
  date: cardLayout.dateFont,
  name: cardLayout.nameFont,
  owner: cardLayout.ownerFont,
  tag: cardLayout.tagFont,
};

// 行は、境界の線(下側)だけで区切る(枠・背景・影はない)。リストは左右に-mx-3で広げ、行の内容を本文の端にそろえる。
const listClassName = "-mx-3 border-t";
const rowClassName = `flex items-center ${cardLayout.padding} text-card-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`;

// スケルトンの棒の大きさ。左に太さの違う2段、右端に1本。
const SKELETON_BARS = {
  primary: "h-4 w-36",
  secondary: "h-3 w-24",
  trailing: "h-5 w-10",
};

// 読み込み後の行と同じ高さ(境界線を含む)・同じ左右の余白で、間隔0の3行。
export function RoundCardsSkeleton() {
  return (
    <div className={listClassName}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          data-testid="round-skeleton-row"
          className={`flex items-center justify-between border-b ${cardLayout.padding}`}
          style={{ height: cardLayout.pitchPx }}
        >
          <div className="flex flex-col gap-2">
            <Skeleton className={SKELETON_BARS.primary} />
            <Skeleton className={SKELETON_BARS.secondary} />
          </div>
          <Skeleton className={SKELETON_BARS.trailing} />
        </div>
      ))}
    </div>
  );
}

// 末尾と0件の文言。行1つと同じ幅・高さ(境界線を含む)の領域の上下左右の中央に置く。境界線は引かない。
export function RowNotice({ children }: { children: string }) {
  return (
    <p
      className="-mx-3 flex items-center justify-center p-4 text-center text-muted-foreground text-sm"
      style={{ height: cardLayout.pitchPx }}
    >
      {children}
    </p>
  );
}

type CardItem = {
  name: string;
  roundDate: string;
  format: string;
  bowType: string;
  ownerNames: string[];
};

// 所有者の名前を縦に並べる行。3人まで1人1行で、4人以上は1〜2行目に2人の名前、3行目に残りの人数「+N」を出す。
function ownerLinesOf(names: string[]): string[] {
  if (names.length <= 3) return names;
  return [...names.slice(0, 2), `+${names.length - 2}`];
}

// 左端の列。所有者の名前を縦に並べ、右に縦線を挟んで左の塊が続く。幅は名前の最小幅で、あふれる名前は「…」で切る。
function OwnersColumn({ names, width }: { names: string[]; width: number }) {
  return (
    <>
      <span
        className="flex shrink-0 flex-col justify-center self-stretch overflow-hidden text-foreground text-xs leading-4"
        style={{ width }}
      >
        {ownerLinesOf(names).map((line, index) => (
          // 名前は重複しうるため、並びの位置で区別する。
          // biome-ignore lint/suspicious/noArrayIndexKey: 行は並びで決まり、入れ替えない。
          <span key={index} className="truncate">
            {line}
          </span>
        ))}
      </span>
      <Divider />
    </>
  );
}

// 左の塊。上に日付とその直下のラウンド名(小さい文字)、その下に種別と弓種のタグ(左寄せ)。どの要素も、列の出し分けで入るときだけ出す。
function NameBlock({
  item,
  shown,
}: {
  item: CardItem;
  shown: ColumnSelection;
}) {
  // 文字の左端を基準にする。塊の左にタグの囲みの余白(tagPadding/2)の分の内側の余白を取り、タグの行だけがその分左へ出る(囲みは文字より左に出る)。所有者の名前の列の縦線から文字の左端までは ownersGap(列の間隔gapとの差だけmarginLeftで調整する)。
  const pad = widthPx.tagPadding / 2;
  const style = {
    marginLeft: (shown.owners ? widthPx.ownersGap - widthPx.gap : 0) - pad,
    paddingLeft: pad,
  };
  const { formatLabel, bowTypeLabel } = useOptionLabels();
  const tag = (label: string) => (
    <span
      className="rounded bg-muted leading-[11px]"
      style={{
        paddingInline: widthPx.tagPadding / 2,
        paddingBlock: widthPx.tagPadding / 2,
      }}
    >
      {label}
    </span>
  );
  return (
    <span
      className="-my-1.5 flex min-w-0 flex-1 flex-col self-stretch overflow-hidden"
      style={{ ...style, paddingTop: lines.top }}
    >
      {/* 3段は、ラウンド名や日付が無くても高さを確保し、日付とタグの位置を変えない。 */}
      <span
        className="whitespace-nowrap text-sm"
        style={{ height: lines.date, lineHeight: `${lines.date}px` }}
      >
        {shown.date && formatCardDate(item.roundDate)}
      </span>
      <span
        className="truncate text-[10px] text-muted-foreground"
        style={{
          height: lines.name,
          lineHeight: `${lines.name}px`,
        }}
      >
        {shown.name && item.name}
      </span>
      <span
        className="flex whitespace-nowrap text-[11px]"
        style={{
          height: lines.tag,
          marginTop: lines.nameToTag,
          marginLeft: -pad,
          gap: widthPx.tagGap,
        }}
      >
        {shown.format && tag(formatLabel(item.format))}
        {shown.bow && tag(bowTypeLabel(item.bowType))}
      </span>
    </span>
  );
}

// 行。左の塊と、種類ごとの右側(trailing)を、列の出し分けの結果に合わせて並べる。
function CardRow({
  kind,
  origin,
  roundId,
  item,
  hasDistances,
  trailing,
}: {
  kind: CardKind;
  // 点数一覧の行だけが、所有者の名前の幅を取る。
  origin: RoundOrigin;
  roundId: string;
  item: CardItem;
  hasDistances: boolean;
  trailing: (shown: ColumnSelection) => ReactNode;
}) {
  const { formatLabel, bowTypeLabel } = useOptionLabels();
  const { ref, metrics } = useCardFit(
    { format: formatLabel(item.format), bow: bowTypeLabel(item.bowType) },
    CARD_FONTS,
  );
  const shown =
    metrics === null
      ? BASE_COLUMNS
      : selectCardColumns(
          kind,
          metrics.available,
          { ...widthPx, ...metrics } satisfies CardWidths,
          {
            hasName: item.name !== "",
            hasDistances,
            withOwners: origin === "history",
          },
        );
  return (
    <AppLink
      ref={ref}
      href={roundPath(roundId, origin)}
      className={rowClassName}
      style={{ gap: widthPx.gap, height: cardLayout.heightPx }}
    >
      {shown.owners && metrics !== null && (
        <OwnersColumn names={item.ownerNames} width={metrics.ownerMin} />
      )}
      <NameBlock item={item} shown={shown} />
      {trailing(shown)}
    </AppLink>
  );
}

function Divider({ marginLeft }: { marginLeft?: number }) {
  return (
    <span
      aria-hidden="true"
      className="shrink-0 self-stretch bg-border"
      style={{ width: widthPx.divider, marginLeft }}
    />
  );
}

// 合計点(距離単位では小計)。固定幅の列の中で右揃え。
function Total({ children }: { children: number }) {
  return (
    <span
      className="shrink-0 whitespace-nowrap text-right font-semibold text-lg"
      style={{ width: widthPx.total }}
    >
      {children}
    </span>
  );
}

function RoundCardItem({
  round,
  origin,
  onDelete,
  onLeave,
}: {
  round: RoundListItem;
  origin: RoundOrigin;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  return (
    <li className="relative border-b">
      <CardRow
        kind="round"
        origin={origin}
        roundId={round.id}
        item={round}
        hasDistances={round.distances.length > 0}
        trailing={(shown) => (
          <>
            {shown.cells > 0 && (
              <>
                <DistanceStrip
                  distances={round.distances}
                  format={round.format}
                  cellCount={shown.cells}
                />
                <Divider marginLeft={-widthPx.gap} />
              </>
            )}
            {shown.total && (
              <>
                <Total>{round.total}</Total>
                {/* メニューのアイコンの場所(アイコンは下のボタンが右端に置く)。 */}
                <span
                  aria-hidden="true"
                  className="shrink-0"
                  style={{ width: widthPx.menu }}
                />
              </>
            )}
          </>
        )}
      />
      {round.owned && (
        <RoundCardMenu round={round} onDelete={onDelete} onLeave={onLeave} />
      )}
    </li>
  );
}

// 自分が所有者のラウンドのカードに置くメニュー。項目は1つで、削除できるラウンドは「削除」、ほかに所有者がいるラウンドは「ラウンドから抜ける」。
function RoundCardMenu({
  round,
  onDelete,
  onLeave,
}: {
  round: RoundListItem;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  const t = useTranslations("rounds");
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={
          round.name === ""
            ? t("roundMenuLabel")
            : t("roundMenuLabelNamed", { name: round.name })
        }
        data-testid="round-menu-trigger"
        className="-translate-y-1/2 absolute top-1/2 right-1 p-2 text-muted-foreground hover:text-foreground"
      >
        <MoreHorizontal className="size-5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {round.deletable ? (
          <DropdownMenuItem
            data-testid="round-delete"
            className="text-destructive data-[highlighted]:text-destructive"
            onClick={() => onDelete(round)}
          >
            {t("delete")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            data-testid="round-leave"
            onClick={() => onLeave(round)}
          >
            {t("membersLeave")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// origin: 行から開く詳細の遷移元。履歴だけが"history"を渡す(ホームは"home"でクエリなし)。
export function RoundCards({
  rounds,
  origin,
  onDelete,
  onLeave,
}: {
  rounds: RoundListItem[];
  origin: RoundOrigin;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  return (
    <ul className={listClassName}>
      {rounds.map((round) => (
        <RoundCardItem
          key={round.id}
          round={round}
          origin={origin}
          onDelete={onDelete}
          onLeave={onLeave}
        />
      ))}
    </ul>
  );
}

function DistanceCardItem({
  item,
  origin,
}: {
  item: DistanceListItem;
  origin: RoundOrigin;
}) {
  const distanceParts = useDistanceParts();
  return (
    <li className="border-b">
      <CardRow
        kind="distance"
        origin={origin}
        roundId={item.roundId}
        item={item}
        hasDistances
        trailing={(shown) => (
          <>
            {shown.cells > 0 && (
              <>
                <span
                  className="flex shrink-0 justify-end whitespace-nowrap text-base leading-5"
                  style={{
                    width: widthPx.distanceCell,
                    paddingInline: widthPx.cellPadding,
                  }}
                >
                  <DistanceLabel
                    {...distanceParts(item, item.format)}
                    alignClassName="items-end"
                    markClassName={cardLayout.distanceMarkText}
                  />
                </span>
                <Divider marginLeft={-widthPx.gap} />
              </>
            )}
            {shown.total && <Total>{item.total}</Total>}
          </>
        )}
      />
    </li>
  );
}

// 距離単位の行。行からそのラウンドの詳細へ移る。削除のメニューは置かない。
export function DistanceCards({
  distances,
  origin,
}: {
  distances: DistanceListItem[];
  origin: RoundOrigin;
}) {
  return (
    <ul className={listClassName}>
      {distances.map((item) => (
        <DistanceCardItem key={item.id} item={item} origin={origin} />
      ))}
    </ul>
  );
}
