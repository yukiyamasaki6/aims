"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { FetchState, Skeleton, useHydrated } from "@/ui";
import { DetailFrame } from "./round-detail-frame";
import { roundIdOfPath } from "./round-path";
import { Scorecard } from "./scorecard";
import { useRoundOpening } from "./use-round-opening";

// 設定と合計のカード(91px)と、標準の1距離(6射×6エンド)のカード(351px)の枠と、中の区画の境目の線。
function ScorecardSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="h-[91px] rounded-xl border">
        <div className="flex h-[45px] items-center border-b px-3">
          <Skeleton className="h-4 w-36" />
        </div>
      </div>
      <div className="h-[351px] rounded-xl border">
        <div className="flex h-[65px] items-center border-b px-3">
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="h-[39px] border-b" />
      </div>
    </div>
  );
}

// 取得中の本文の全体と、題名の場所。本文のカードの数と中身(距離の数、読むだけか、テンキー・完了の帯の有無)が全て値で決まり、確定している部分が枠だけなので、本文の全体を骨組みにする。
function DetailLoading() {
  return (
    <DetailScroll title={<Skeleton className="my-0.5 h-4 w-24" />}>
      <div role="status" aria-busy="true">
        <ScorecardSkeleton />
      </div>
    </DetailScroll>
  );
}

// 取得中・見つからない・失敗の本文。スクロールの入れ物と、幅を絞った列。
function DetailScroll({
  title,
  children,
}: {
  title?: ReactNode;
  children: ReactNode;
}) {
  return (
    <DetailFrame title={title}>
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

// 詳細の画面(/rounds/<id>)。経路はIDの読み取りにだけ使い、最初の描画は取得中の枠になる(全てのIDで同じ静的な枠を配るため、水和が一致する)。
// IDごとに部品を作り直し、別のラウンドへ移ると前の開く手順を捨てる。
export function RoundDetailScreen() {
  const roundId = roundIdOfPath(usePathname());
  return roundId ? (
    <RoundDetailLoader key={roundId} roundId={roundId} />
  ) : (
    <InvalidRoundDetail />
  );
}

// IDが読めない経路(枠のプレースホルダー、UUIDでないID)。問い合わせず、最初の描画は取得中の枠、その後は見つからない。
function InvalidRoundDetail() {
  const hydrated = useHydrated();
  if (!hydrated) return <DetailLoading />;
  return (
    <DetailScroll>
      <NotFoundState />
    </DetailScroll>
  );
}

// 開く手順の表示を描く。存在の判断・取得・再試行は手順が持つ。
function RoundDetailLoader({ roundId }: { roundId: string }) {
  const { view, retry } = useRoundOpening(roundId);
  if (view.kind === "shown") {
    return (
      <Scorecard
        roundId={roundId}
        state={view.state}
        targetFaces={view.targetFaces}
      />
    );
  }
  if (view.kind === "loading") return <DetailLoading />;
  return (
    <DetailScroll>
      {view.kind === "not-found" ? (
        <NotFoundState />
      ) : (
        <FetchState view={{ status: view.kind }} onRetry={retry} />
      )}
    </DetailScroll>
  );
}
