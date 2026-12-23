import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { roundPath } from "@/routes";
import { AppLink } from "@/shell";
import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ROW_SEPARATOR_CLASS,
  ROW_SHAPE_CLASS,
  Skeleton,
} from "@/ui";
import type { CategoryOption, WeatherOption, WindOption } from "../rules";
import type { DistanceListItem, RoundListItem } from "./card-items";
import { cardLayout, cardStages } from "./card-layout";
import { WeatherIcon, WindIcon } from "./condition-icons";
import {
  BlankBaleStrip,
  DistanceLabel,
  DistanceStrip,
  useDistanceParts,
} from "./distance-strip";
import type { RoundOrigin } from "./origin";
import { useOptionLabels } from "./use-option-labels";

// 点数カードに出す日付。ISO形式(YYYY-MM-DD)の年月日の数字を、ロケールやタイムゾーンに頼らずスラッシュでつなぐ(ゼロ埋めのまま)。
function formatCardDate(roundDate: string): string {
  return roundDate.replaceAll("-", "/");
}

const { widthPx, lines } = cardLayout;

// 行は、行の間の線だけで区切る(枠・背景・影はない)。リストは左右に-mx-3で広げ、行の内容を本文の端にそろえる。
const listClassName = "-mx-3";
// 一覧の幅を、列の出し分けの段階(cardStages)の基準にする。
const cardListClassName = `@container ${listClassName}`;
const rowClassName = `relative flex items-center ${cardLayout.padding} text-card-foreground transition-colors hover:bg-muted/60 ${ROW_SHAPE_CLASS}`;

// 読み込み後の行と同じ高さ(境界線を含む)・同じ左右の位置の線で、間隔0の3行。棒の左端は、ほかの画面の仮表示とそろえる。
export function RoundCardsSkeleton() {
  return (
    <div className={listClassName}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          data-testid="round-skeleton-row"
          className={cn("flex items-center px-6", ROW_SEPARATOR_CLASS)}
          style={{ height: cardLayout.pitchPx }}
        >
          <Skeleton className="h-4 w-36" />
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
  category: CategoryOption;
  weather: WeatherOption | null;
  wind: WindOption | null;
  ownerNames: string[];
};

// 所有者の名前を縦に並べる行。3人まで1人1行で、4人以上は1〜2行目に2人の名前、3行目に残りの人数「+N」を出す。
function ownerLinesOf(names: string[]): string[] {
  if (names.length <= 3) return names;
  return [...names.slice(0, 2), `+${names.length - 2}`];
}

// 左端の列(チームを選んだ点数一覧だけ)。所有者の名前を縦に並べ、右に縦線を挟んで左の塊が続く。幅は固定で、あふれる名前は「…」で切る。一覧の幅が入る段階だけ出す。
function OwnersColumn({ names }: { names: string[] }) {
  return (
    <span
      className={cn("shrink-0 self-stretch", cardStages.owners)}
      style={{ gap: widthPx.gap }}
    >
      <span
        className="flex flex-col justify-center overflow-hidden text-foreground text-xs leading-4"
        style={{ width: widthPx.owners }}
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
    </span>
  );
}

// タグの絵の大きさ。タグの文字(11px)の高さに収め、タグの高さを変えない。
const TAG_ICON_CLASS = "size-[11px]";

// 左の塊。上に日付と区分の文字、その直下のラウンド名(小さい文字)、その下にタグ(左寄せ)。タグは、種別、弓種、天気、風(設定があるときだけ)の順に並べ、天気と風は絵を添える。ラウンド名は残りの幅で「…」で切る。タグは1行の高さの中で折り返し、入らないタグは2行目へ送って見せない(後ろのタグから隠れる)。
function NameBlock({ item }: { item: CardItem }) {
  // 文字の左端を基準にする。塊の左にタグの囲みの余白(tagPadding/2)の分の内側の余白を取り、タグの行だけがその分左へ出る(囲みは文字より左に出る)。
  const pad = widthPx.tagPadding / 2;
  const style = { marginLeft: -pad, paddingLeft: pad };
  const t = useTranslations("rounds");
  const { formatLabel, bowTypeLabel, categoryLabel, weatherLabel, windLabel } =
    useOptionLabels();
  // `icon`は、絵を添えるタグの絵。`hiddenPrefix`は項目名で、読み上げだけに出す。
  const tag = (
    label: string,
    decoration?: { icon: ReactNode; hiddenPrefix: string },
  ) => (
    <span
      className={cn(
        "rounded bg-muted leading-[11px]",
        decoration && "inline-flex items-center gap-0.5",
      )}
      style={{
        paddingInline: widthPx.tagPadding / 2,
        paddingBlock: widthPx.tagPadding / 2,
      }}
    >
      {decoration?.icon}
      {decoration && <span className="sr-only">{decoration.hiddenPrefix}</span>}
      {label}
    </span>
  );
  return (
    <span
      className="-my-1.5 flex min-w-0 flex-1 flex-col self-stretch overflow-hidden"
      style={{ ...style, paddingTop: lines.top }}
    >
      {/* 3段は、ラウンド名や日付が無くても高さを確保し、日付とタグの位置を変えない。 */}
      {/* 日付の右隣に区分(練習・試合)を、日付と同じ見た目の文字で置く。段階の基準の幅に含めるので、いつも入る。 */}
      <span
        className="flex whitespace-nowrap text-sm"
        style={{
          height: lines.date,
          lineHeight: `${lines.date}px`,
          columnGap: widthPx.gap,
        }}
      >
        <span>{formatCardDate(item.roundDate)}</span>
        <span>{categoryLabel(item.category)}</span>
      </span>
      <span
        className="truncate text-[10px] text-muted-foreground"
        style={{
          height: lines.name,
          lineHeight: `${lines.name}px`,
        }}
      >
        {item.name}
      </span>
      <span
        className="flex flex-wrap overflow-hidden whitespace-nowrap text-[11px]"
        style={{
          height: lines.tag,
          marginTop: lines.nameToTag,
          marginLeft: -pad,
          columnGap: widthPx.tagGap,
        }}
      >
        {tag(formatLabel(item.format))}
        {tag(bowTypeLabel(item.bowType))}
        {item.weather !== null &&
          tag(weatherLabel(item.weather), {
            icon: (
              <WeatherIcon value={item.weather} className={TAG_ICON_CLASS} />
            ),
            hiddenPrefix: t("roundConfigWeatherItem"),
          })}
        {item.wind !== null &&
          tag(windLabel(item.wind), {
            icon: <WindIcon value={item.wind} className={TAG_ICON_CLASS} />,
            hiddenPrefix: t("roundConfigWindItem"),
          })}
      </span>
    </span>
  );
}

// 行。所有者の名前の列(`withOwners`のときだけ)、左の塊、種類ごとの右側(trailing)を並べる。
function CardRow({
  origin,
  withOwners,
  roundId,
  item,
  trailing,
}: {
  origin: RoundOrigin;
  withOwners: boolean;
  roundId: string;
  item: CardItem;
  trailing: ReactNode;
}) {
  return (
    <AppLink
      href={roundPath(roundId, origin)}
      className={rowClassName}
      style={{ gap: widthPx.gap, height: cardLayout.heightPx }}
    >
      {withOwners && <OwnersColumn names={item.ownerNames} />}
      <NameBlock item={item} />
      {trailing}
    </AppLink>
  );
}

function Divider() {
  return (
    <span
      aria-hidden="true"
      className="shrink-0 self-stretch bg-border"
      style={{ width: widthPx.divider }}
    />
  );
}

// 合計点(距離単位では小計)。固定幅の列の中で右揃え。近射は合計点を持たず、列の幅だけを空ける(nullを渡す)。
function Total({ children }: { children: number | null }) {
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
  withOwners,
  onDelete,
  onLeave,
}: {
  round: RoundListItem;
  origin: RoundOrigin;
  withOwners: boolean;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  const stages = withOwners ? cardStages.roundWithOwners : cardStages.round;
  const blankBale = round.mode === "blank_bale";
  return (
    <li className={ROW_SEPARATOR_CLASS}>
      <CardRow
        origin={origin}
        withOwners={withOwners}
        roundId={round.id}
        item={round}
        trailing={
          <>
            {blankBale ? (
              <BlankBaleStrip
                arrowCount={round.arrowCount ?? 0}
                stages={stages}
              />
            ) : (
              round.distances.length > 0 && (
                <DistanceStrip
                  distances={round.distances}
                  format={round.format}
                  stages={stages}
                />
              )
            )}
            <Total>{blankBale ? null : round.total}</Total>
            {/* メニューのアイコンの場所(アイコンは下のボタンが右端に置く)。 */}
            <span
              aria-hidden="true"
              className="shrink-0"
              style={{ width: widthPx.menu }}
            />
          </>
        }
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
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("roundMenuLabel")}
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
// withOwners: 所有者の名前の列を出す(チームを選んだ点数一覧だけ)。
export function RoundCards({
  rounds,
  origin,
  withOwners = false,
  onDelete,
  onLeave,
}: {
  rounds: RoundListItem[];
  origin: RoundOrigin;
  withOwners?: boolean;
  onDelete: (round: RoundListItem) => void;
  onLeave: (round: RoundListItem) => void;
}) {
  return (
    <ul className={cardListClassName}>
      {rounds.map((round) => (
        <RoundCardItem
          key={round.id}
          round={round}
          origin={origin}
          withOwners={withOwners}
          onDelete={onDelete}
          onLeave={onLeave}
        />
      ))}
    </ul>
  );
}

function DistanceCardItem({
  item,
  withOwners,
}: {
  item: DistanceListItem;
  withOwners: boolean;
}) {
  const distanceParts = useDistanceParts();
  return (
    <li className={ROW_SEPARATOR_CLASS}>
      <CardRow
        origin="history"
        withOwners={withOwners}
        roundId={item.roundId}
        item={item}
        trailing={
          <>
            <span
              className={cn(
                "shrink-0 self-stretch",
                withOwners
                  ? cardStages.distanceWithOwners
                  : cardStages.distance,
              )}
            >
              <span
                className="flex items-center justify-end whitespace-nowrap text-base leading-5"
                style={{
                  width: widthPx.distanceCell,
                  paddingInline: widthPx.cellPadding,
                }}
              >
                <DistanceLabel {...distanceParts(item, item.format)} />
              </span>
              <Divider />
            </span>
            <Total>{item.total}</Total>
          </>
        }
      />
    </li>
  );
}

// 距離単位の行(点数一覧だけ)。行からそのラウンドの詳細へ移る。削除のメニューは置かない。withOwnersはRoundCardsと同じ。
export function DistanceCards({
  distances,
  withOwners,
}: {
  distances: DistanceListItem[];
  withOwners: boolean;
}) {
  return (
    <ul className={cardListClassName}>
      {distances.map((item) => (
        <DistanceCardItem key={item.id} item={item} withOwners={withOwners} />
      ))}
    </ul>
  );
}
