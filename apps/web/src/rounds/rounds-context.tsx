"use client";

import { type ReactNode, useState } from "react";
import { RoundRecordsProvider } from "./ledger";
import { MembershipProvider } from "./membership";
import { ReferenceProvider, useReference } from "./reference";
import { partsOf, type Rounds } from "./rounds";
import type { TargetFaceOption } from "./rules";
import { ScorecardProvider } from "./scorecard";
import { SheetReadingProvider } from "./sheet-reading";
import { RoundStartProvider } from "./start";

// ラウンドの画面と、ラウンドの部品を使う画面(履歴)へ、アプリで1つの子の生成物(記録の持ち主、的とプリセットの写し、所有者の操作)を渡す。
export function RoundsProvider({
  rounds,
  children,
}: {
  rounds: Rounds;
  children: ReactNode;
}) {
  const {
    records,
    reference,
    membership,
    roundStart,
    sheetReading,
    scorecard,
  } = partsOf(rounds);
  return (
    <RoundRecordsProvider records={records}>
      <ReferenceProvider reference={reference}>
        <MembershipProvider membership={membership}>
          <RoundStartProvider start={roundStart}>
            <SheetReadingProvider reading={sheetReading}>
              <ScorecardProvider deps={scorecard}>{children}</ScorecardProvider>
            </SheetReadingProvider>
          </RoundStartProvider>
        </MembershipProvider>
      </ReferenceProvider>
    </RoundRecordsProvider>
  );
}

// 端末に写した的の一覧。写しが無ければ空の一覧とする。最初の描画のときに1回だけ読む(履歴の条件の的の選択)。
export function useSavedTargetFaces(): TargetFaceOption[] {
  const { targetFaces } = useReference();
  const [faces] = useState(() => targetFaces.saved() ?? []);
  return faces;
}
