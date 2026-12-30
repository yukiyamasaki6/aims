// ラウンドの開始。開始の日付(端末のローカルの日付)を決め、作成の意図を記録の持ち主へ渡し、保存と送信を待たずに詳細の画面へ移る。
// 変更の形とIDは、記録の持ち主が組み立てる。サインインは確かめない(書き込みを認めるかは、送信のときにサーバーが決める)。
import { roundPath } from "@/routes";
import type { PageNavigation } from "@/shell";
import type { Clock } from "@/signals";
import type { RoundRecords } from "../ledger";
import type { NewRoundInput, Preset } from "../rules";
import { type SheetRead, sheetRoundOf } from "../sheet-reading";

export type RoundStart = {
  // 選んだプリセット(無ければnull)でラウンドを開始し、詳細の画面へ移る。移ったら真、移らないと決まったら偽で解決する。
  start(preset: Preset | null): Promise<boolean>;
  // 種別と弓種を既定値にした近射のラウンドを開始し、詳細の画面へ移る。
  startBlankBale(): Promise<boolean>;
  // 写真の読みの結果(種別、弓種、距離、的、矢、日付)でラウンドを開始し、詳細の画面へ移る。作ったラウンドのIDは、移る前に`onCreated`へ渡す。
  startFromSheet(
    read: SheetRead,
    onCreated?: (roundId: string) => void,
  ): Promise<boolean>;
};

// 開始の日付。開始の時点の端末のローカルの日付(YYYY-MM-DD)である。
// 時差(東が正、分)を足した時刻のUTCの表現の日付の部分が、ローカルの日付になる(実行環境のタイムゾーンに触れない)。
function roundDateOf(now: number, utcOffsetMinutes: number): string {
  return new Date(now + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function createRoundStart(deps: {
  records: Pick<RoundRecords, "create" | "createFromSheet">;
  clock: Clock;
  pageNavigation: Pick<PageNavigation, "go">;
}): RoundStart {
  const { records, clock, pageNavigation } = deps;
  function begin(
    input: { mode: "target"; preset: Preset | null } | { mode: "blank_bale" },
  ) {
    const roundDate = roundDateOf(clock.now(), clock.utcOffsetMinutes());
    const created: NewRoundInput = { ...input, roundDate };
    const { roundId } = records.create(created);
    return pageNavigation.go(roundPath(roundId));
  }
  const roundDate = () => roundDateOf(clock.now(), clock.utcOffsetMinutes());
  return {
    startFromSheet(read, onCreated) {
      const round = sheetRoundOf(read, roundDate());
      if (round === null) return Promise.resolve(false);
      const { roundId } = records.createFromSheet(round);
      onCreated?.(roundId);
      return pageNavigation.go(roundPath(roundId));
    },
    start: (preset) => begin({ mode: "target", preset }),
    startBlankBale: () => begin({ mode: "blank_bale" }),
  };
}
