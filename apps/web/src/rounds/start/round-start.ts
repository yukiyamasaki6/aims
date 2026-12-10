// ラウンドの開始。開始の日付(端末のローカルの日付)を決め、作成の意図を記録の持ち主へ渡し、保存と送信を待たずに詳細の画面へ移る。
// 変更の形とIDは、記録の持ち主が組み立てる。サインインは確かめない(書き込みを認めるかは、送信のときにサーバーが決める)。
import { type WhenOnline, whenOnline } from "@/action";
import { roundPath } from "@/routes";
import type { PageNavigation } from "@/shell";
import type { Clock, Connectivity } from "@/signals";
import type { RoundRecords } from "../ledger";
import type { Preset } from "../rules";

export type RoundStart = {
  // 選んだプリセット(無ければnull)でラウンドを開始し、詳細の画面へ移る。
  start(preset: Preset | null): void;
  // プリセットの一覧の取得が通信できなかったときの、取り直しの合図。
  whenOnline: WhenOnline;
};

// 開始の日付。開始の時点の端末のローカルの日付(YYYY-MM-DD)である。
// 時差(東が正、分)を足した時刻のUTCの表現の日付の部分が、ローカルの日付になる(実行環境のタイムゾーンに触れない)。
export function roundDateOf(now: number, utcOffsetMinutes: number): string {
  return new Date(now + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function createRoundStart(deps: {
  records: Pick<RoundRecords, "create">;
  clock: Clock;
  connectivity: Connectivity;
  pageNavigation: Pick<PageNavigation, "go">;
}): RoundStart {
  const { records, clock, connectivity, pageNavigation } = deps;
  return {
    start(preset) {
      const { roundId } = records.create({
        preset,
        roundDate: roundDateOf(clock.now(), clock.utcOffsetMinutes()),
      });
      pageNavigation.go(roundPath(roundId));
    },
    whenOnline: (listener) => whenOnline(connectivity, listener),
  };
}
