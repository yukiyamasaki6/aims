"use client";

import { useTranslations } from "next-intl";
import { AggregateInputFigure } from "./aggregate-input-figure";
import { CloudFigure } from "./cloud-figure";
import { CsvFigure } from "./csv-figure";
import { HistoryFigure } from "./history-figure";
import { IntroActions } from "./intro-actions";
import { IntroCard } from "./intro-card";
import { OfflineFigure } from "./offline-figure";
import { PresetFigure } from "./preset-figure";
import { SetupFigure } from "./setup-figure";
import { ShotPositionFigure } from "./shot-position-figure";
import { TeamRecordFigure } from "./team-record-figure";
import { TeamShareFigure } from "./team-share-figure";

const ITEMS = [
  {
    id: "setup",
    details: [
      "setupDetail1",
      "setupDetail2",
      "setupDetail3",
      "setupDetail4",
      "setupDetail5",
    ],
    Figure: SetupFigure,
  },
  {
    id: "preset",
    details: ["presetDetail1", "presetDetail2"],
    Figure: PresetFigure,
  },
  {
    id: "shotPosition",
    details: ["shotPositionDetail1", "shotPositionDetail2"],
    Figure: ShotPositionFigure,
  },
  {
    id: "aggregateInput",
    details: ["aggregateInputDetail1", "aggregateInputDetail2"],
    Figure: AggregateInputFigure,
  },
  {
    id: "cloud",
    details: ["cloudDetail1", "cloudDetail2"],
    Figure: CloudFigure,
  },
  {
    id: "offline",
    details: [],
    Figure: OfflineFigure,
  },
  {
    id: "teamRecord",
    details: [
      "teamRecordDetail1",
      "teamRecordDetail2",
      "teamRecordDetail3",
      "teamRecordDetail4",
      "teamRecordDetail5",
    ],
    Figure: TeamRecordFigure,
  },
  {
    id: "teamShare",
    details: ["teamShareDetail1", "teamShareDetail2", "teamShareDetail3"],
    Figure: TeamShareFigure,
  },
  {
    id: "history",
    details: ["historyDetail1", "historyDetail2", "historyDetail3"],
    Figure: HistoryFigure,
  },
  {
    id: "csv",
    details: ["csvDetail1", "csvDetail2"],
    Figure: CsvFigure,
  },
] as const;

// 紹介画面。ロゴのヘッダー、スクロール、フッターは、紹介と文書の画面に共通の枠が持つ。認証状態によらず同じ内容である。
export function IntroScreen() {
  const t = useTranslations("introduction");
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col items-center gap-8 p-8">
      <div className="flex w-full max-w-3xl flex-col items-center gap-6 text-center">
        <h1 className="font-heading text-3xl leading-tight font-bold tracking-tight text-balance [word-break:auto-phrase] sm:text-4xl">
          {t("catch")}
        </h1>
        <IntroActions />
      </div>
      <div className="@container grid w-full gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))]">
        {ITEMS.map(({ id, details, Figure }, index) => (
          <IntroCard
            key={id}
            number={String(index + 1).padStart(2, "0")}
            figure={<Figure />}
            title={t(`${id}Title`)}
            body={t(`${id}Body`)}
            details={details.map((key) => t(key))}
          />
        ))}
      </div>
      <IntroActions />
    </main>
  );
}
