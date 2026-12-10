import type { Clock } from "@/lib/clock/contract/clock";
import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { roundPath } from "@/routes";
import type { Preset } from "../domain/preset";
import { type RoundCreated, roundCreatedDraftOf } from "../domain/round-start";
import type { RoundRecordHub } from "./round-record-hub";
import type { UniqueIds } from "./unique-ids";

export type RoundStart = {
  startRound(preset: Preset | null): void;
};

// 選択したプリセット(無ければnull)でラウンドを開始する。作成を記録へ追記し、端末への保存と送信を待たずに詳細の画面へ進む。
// 画面の移動は文書を読み込み直さないため、保存は移った後も続き、詳細はメモリの記録から描く。
// サインインは確かめない。書き込みを認めるかは送信のときにサーバーが決め、セッションを失ったときはセッションの見張りがサインインの画面へ移す。
export function createRoundStart(deps: {
  hub: Pick<RoundRecordHub, "append" | "userId">;
  ids: Pick<UniqueIds, "next">;
  clock: Clock;
  pageNavigation: Pick<PageNavigation, "go">;
}): RoundStart {
  const { hub, ids, clock, pageNavigation } = deps;

  return {
    startRound(preset) {
      // IDはどれも新しい値で、振る順は意味を持たない。
      const draft = roundCreatedDraftOf(
        preset,
        clock.now(),
        clock.utcOffsetMinutes(),
      );
      const operation: RoundCreated = {
        ...draft,
        eventId: ids.next(),
        roundId: ids.next(),
        creatorUserId: hub.userId(),
        distances: draft.distances.map((d) => ({
          ...d,
          eventId: ids.next(),
          id: ids.next(),
        })),
      };
      void hub.append(operation.roundId, operation);
      pageNavigation.go(roundPath(operation.roundId));
    },
  };
}
