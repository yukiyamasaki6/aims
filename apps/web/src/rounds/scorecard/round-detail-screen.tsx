"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useArrival } from "@/shell";
import { FetchState, useHydrated } from "@/ui";
import { type RoundOpening, roundKeyOf } from "./opening";
import { DetailFrame } from "./round-detail-frame";
import { roundIdOfPath } from "./round-path";
import { Scorecard } from "./scorecard";
import { useScorecardDeps } from "./scorecard-context";
import { useRoundOpening } from "./use-round-opening";

// 本文が確定していない間(中は空)・見つからない・失敗の画面。スクロールの入れ物と、幅を絞った列。
function DetailScroll({ children }: { children?: ReactNode }) {
  return (
    <DetailFrame>
      <main className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-xl flex-1 flex-col px-8 pt-4 pb-8">
          {children}
        </div>
      </main>
    </DetailFrame>
  );
}

// ラウンドが見つからない(存在しない・読めない・削除済み)表示。
function NotFoundState() {
  const t = useTranslations("rounds");
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-sm">
      <p>{t("detailNotFound")}</p>
    </div>
  );
}

// 詳細の画面(/rounds/<id>)。経路はIDの読み取りにだけ使い、準備した開く手順が届くまでは枠だけを描く(全てのIDで同じ静的な枠を配るため、水和が一致する)。
// IDごとに部品を作り直し、別のラウンドへ移ると前の開く手順を止める。
export function RoundDetailScreen() {
  const roundId = roundIdOfPath(usePathname());
  return roundId ? (
    <RoundArrival key={roundId} roundId={roundId} />
  ) : (
    <InvalidRoundDetail />
  );
}

// IDが読めない経路(枠のプレースホルダー、UUIDでないID)。問い合わせず、最初の描画は枠だけ、その後は見つからない。
function InvalidRoundDetail() {
  const hydrated = useHydrated();
  if (!hydrated) return <DetailScroll />;
  return (
    <DetailScroll>
      <NotFoundState />
    </DetailScroll>
  );
}

function RoundArrival({ roundId }: { roundId: string }) {
  const opening = useArrival<RoundOpening>(
    useScorecardDeps().navigation,
    roundKeyOf(roundId),
  );
  if (opening === null) return <DetailScroll />;
  return <OpenedRound roundId={roundId} opening={opening} />;
}

// 開く手順の表示を描く。存在の判断・取得・再試行は手順が持つ。
function OpenedRound({
  roundId,
  opening,
}: {
  roundId: string;
  opening: RoundOpening;
}) {
  const { view, retry } = useRoundOpening(opening);
  if (view.kind === "shown") {
    return (
      <Scorecard
        roundId={roundId}
        state={view.state}
        targetFaces={view.targetFaces}
        reopen={retry}
      />
    );
  }
  if (view.kind === "loading") return <DetailScroll />;
  return (
    <DetailScroll>
      {view.kind === "not-found" ? (
        <NotFoundState />
      ) : (
        <FetchState
          view={{ status: view.kind }}
          retrying={view.retrying}
          onRetry={retry}
        />
      )}
    </DetailScroll>
  );
}
