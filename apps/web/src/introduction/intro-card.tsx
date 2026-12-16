import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@/ui";
import { FIGURE_BACKGROUND } from "./figure-svg";

type IntroCardProps = {
  number: string;
  figure: ReactNode;
  title: string;
  body: string;
  // 詳細の行。空なら、開閉する詳細を置かない。
  details: readonly string[];
};

// 紹介のカード1枚。上に図、下に番号・見出し・本文と、開閉する詳細(箇条書き)を置く。開閉はブラウザの標準の動きで、水和の前でも動く。
// 開閉の高さの変化は、詳細の内容の領域(::details-content)の行の高さを0frから1frへ遷移させてCSSだけで滑らかにする。動きを減らす設定では即時に開閉する。
// WebKitでは閉じる動きが、`::details-content`に対応しないブラウザでは開閉の動きが即時になる。縮む要素(min-h-0 overflow-hidden)の内側に余白を置き、閉じた高さに余白が残らないようにする。
// 親の格子の2行を使う(subgrid)。上の行(図と本文)は同じ段で高さがそろい、下の行(詳細)はカードごとに内容の高さになる。
// このため、閉じている間は同じ段のカードの高さがそろい、詳細を開くと開いたカードだけが伸びる。カードの枠は、行ごとの2つの要素で描く。
// 詳細が無いカードは、同じ段の高さがそろうように、下の行に閉じた詳細の分の空きを取る。格子が1列(幅37rem=カードの最小幅18rem×2+隙間1rem、未満)のときは、そろえる相手が無いので空きを取らない。
export function IntroCard({
  number,
  figure,
  title,
  body,
  details,
}: IntroCardProps) {
  const t = useTranslations("introduction");
  return (
    <article className="row-span-2 grid grid-rows-subgrid gap-y-0">
      <div className="flex flex-col overflow-hidden rounded-t-xl border border-b-0 bg-background">
        <div
          className="flex items-center justify-center p-4 text-foreground"
          style={{ backgroundColor: FIGURE_BACKGROUND }}
        >
          {figure}
        </div>
        <div
          className={cn(
            "flex flex-col gap-2 px-4 pt-4 pb-3",
            details.length === 0 && "@max-[37rem]:pb-1",
          )}
        >
          <p className="font-heading text-sm text-muted-foreground">{number}</p>
          <h2 className="font-heading text-base leading-snug font-medium">
            {title}
          </h2>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>
      </div>
      {details.length > 0 ? (
        <div className="self-start rounded-b-xl border border-t-0 bg-background px-4 pb-4">
          <details className="group border-t pt-2 details-content:grid details-content:grid-rows-[0fr] details-content:transition-[grid-template-rows,content-visibility] details-content:transition-discrete details-content:duration-200 open:details-content:grid-rows-[1fr] motion-reduce:details-content:transition-none">
            <summary
              aria-label={t("introCardDetailsLabel", { title })}
              className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden"
            >
              <ChevronDown
                className="size-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
              {t("introCardDetails")}
            </summary>
            <div className="min-h-0 overflow-hidden">
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
                {details.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </details>
        </div>
      ) : (
        <div className="self-start rounded-b-xl border border-t-0 bg-background px-4 pb-4 @max-[37rem]:pb-3">
          <div className="invisible border-t pt-2 @max-[37rem]:hidden">
            <div className="h-7" />
          </div>
        </div>
      )}
    </article>
  );
}
