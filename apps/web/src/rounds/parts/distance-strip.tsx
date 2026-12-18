import { useTranslations } from "next-intl";
import { cn } from "@/ui";
import type { DistanceSubtotal } from "./card-items";
import { cardLayout, type cardStages } from "./card-layout";

type StripStages = (typeof cardStages)["round" | "roundWithOwners"];
const CELL_COUNTS = [2, 3, 4] as const;
type CellCount = (typeof CELL_COUNTS)[number];

// 距離のまとまりの文字。フィールドだけ、上の段にMarked/Unmarkedを出す。フィールド以外は距離だけ。距離が無いときは、どちらも距離の段を空にする。
export function useDistanceParts() {
  const t = useTranslations("rounds");
  return (
    { distance, isMarked }: Pick<DistanceSubtotal, "distance" | "isMarked">,
    format: string,
  ): { mark: string; distance: string } => {
    const text =
      distance === null
        ? ""
        : t("historyDistanceMarked", { distance: String(distance) });
    if (format !== "field") return { mark: "", distance: text };
    return {
      mark: t(isMarked ? "distanceMarked" : "distanceUnmarked"),
      distance: text,
    };
  };
}

// 距離単位のカードの距離のまとまり。上の段にMarked/Unmarked、下の段に距離を、右に揃えて置く。
export function DistanceLabel({
  mark,
  distance,
}: {
  mark: string;
  distance: string;
}) {
  return (
    <span className="flex flex-col items-end gap-0.5">
      {mark !== "" && (
        <span className={cardLayout.distanceMarkText}>{mark}</span>
      )}
      <span>{distance}</span>
    </span>
  );
}

// 距離の数がセル数(「+N」のセルも1つと数える)以下なら全部、多ければ(セル数-1)個の距離と、最後のセルに残りの距離数「+N」。
// i番目の距離を出す最小のセル数。どのセル数でも出さなければnull。
function firstCellCountOf(index: number, count: number): CellCount | null {
  return (
    CELL_COUNTS.find((cells) =>
      count <= cells ? index < count : index < cells - 1,
    ) ?? null
  );
}

// 1列目以外の列の左に置く区切り線(列の間の6pxの中で、中央のすぐ左の画素)。距離と小計の2段にまたがる1本で、カードの縦線と同じ色・太さ(長さだけ短い)。
const DIVIDER_CLASS =
  "relative before:absolute before:inset-y-0 before:-left-1 before:my-auto before:h-6 before:w-px before:bg-border";
const CELL_CLASS = "w-10 shrink-0 flex-col";

// ラウンド単位の中央の列。距離と小計を同じ列に、全カード共通の固定幅で右揃えに並べる(同じセル数なら全カードで列の位置が一致する)。セル数は一覧の幅の段階(`stages`)で決まり、各セルは出す段階だけで表示する。「+N」のセルは段をまたぎ、まとまりの上下中央に置く。Marked/Unmarked の段は、フィールドだけに取る。右に縦線を続ける。
export function DistanceStrip({
  distances,
  format,
  stages,
}: {
  distances: DistanceSubtotal[];
  format: string;
  stages: StripStages;
}) {
  const t = useTranslations("rounds");
  const distanceParts = useDistanceParts();
  const field = format === "field";
  return (
    <span className={cn("shrink-0 self-stretch", stages.strip)}>
      <span
        className={cn(
          "flex items-center justify-end gap-1.5 whitespace-nowrap",
          stages.width,
        )}
      >
        {distances.map((d, index) => {
          const cells = firstCellCountOf(index, distances.length);
          if (cells === null) return null;
          const { mark, distance } = distanceParts(d, format);
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: 距離は並びの位置で区別する。
              key={index}
              className={cn(
                CELL_CLASS,
                stages.from[cells],
                index > 0 && DIVIDER_CLASS,
              )}
            >
              {field && (
                <span className="flex h-3 items-end justify-center">
                  <span className={cardLayout.markText}>{mark}</span>
                </span>
              )}
              <span className="flex h-5 items-center justify-center font-medium text-sm leading-[14px]">
                {distance}
              </span>
              <span className="flex h-4 items-center justify-center text-muted-foreground text-xs tabular-nums leading-4">
                {d.total}
              </span>
            </span>
          );
        })}
        {CELL_COUNTS.filter((cells) => distances.length > cells).map(
          (cells) => (
            <span
              key={`more-${cells}`}
              className={cn(
                CELL_CLASS,
                stages.only[cells],
                DIVIDER_CLASS,
                "items-center justify-center self-stretch text-muted-foreground text-xs",
              )}
            >
              {t("historyDistancesRest", {
                count: String(distances.length - (cells - 1)),
              })}
            </span>
          ),
        )}
      </span>
      <span aria-hidden="true" className="w-px shrink-0 bg-border" />
    </span>
  );
}

// 近射のラウンドの中央の列。距離ごとの一覧の場所に、距離のセルと同じ幅のセルを1つ置き、射数だけを単位付きで上下中央に出す。
// 距離ごとの一覧と同じ幅の段階(`stages`)で表示し、同じ幅の列で右に揃えて、ほかのカードの距離ごとの一覧と右端の位置を合わせる。右に縦線を続ける。
export function BlankBaleStrip({
  arrowCount,
  stages,
}: {
  arrowCount: number;
  stages: StripStages;
}) {
  const t = useTranslations("rounds");
  return (
    <span className={cn("shrink-0 self-stretch", stages.strip)}>
      <span
        className={cn(
          "flex items-center justify-end whitespace-nowrap",
          stages.width,
        )}
      >
        <span
          className={cn(
            CELL_CLASS,
            "flex items-center justify-center self-stretch font-medium text-sm tabular-nums",
          )}
        >
          {t("arrowCountUnit", { count: String(arrowCount) })}
        </span>
      </span>
      <span aria-hidden="true" className="w-px shrink-0 bg-border" />
    </span>
  );
}
