import type { Clock } from "@/lib/clock/contract/clock";
import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { roundPath } from "@/routes";
import type { Preset } from "../domain/preset";
import { type RoundCreated, roundCreatedDraftOf } from "../domain/round-start";
import { roundStreamId } from "../domain/sync-events";
import type { RoundRecordHub } from "./round-record-hub";
import type { UniqueIds } from "./unique-ids";

export type RoundStart = {
  startRound(preset: Preset | null, isCurrent: () => boolean): Promise<void>;
};

// 選択したプリセット(無ければnull)でラウンドを開始する。端末への保存の完了だけを待ち、送信を待たずに詳細の画面へ進む。
// サインインは確かめない。書き込みを認めるかは送信のときにサーバーが決め、セッションを失ったときはセッションの見張りがサインインの画面へ移す。
// 追記の保存の待ちの後に画面が無くなったときは、遷移しない(離れた後の強制遷移を防ぐ)。副作用が手続きの中の待ちの後にあるため、呼び出し側の`isCurrent`で守る。
export function createRoundStart(deps: {
  hub: Pick<RoundRecordHub, "append" | "userId">;
  ids: Pick<UniqueIds, "next">;
  clock: Clock;
  pageNavigation: Pick<PageNavigation, "go">;
}): RoundStart {
  const { hub, ids, clock, pageNavigation } = deps;

  return {
    async startRound(preset, isCurrent) {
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
      await hub.append(roundStreamId(operation.roundId), operation);
      if (isCurrent()) pageNavigation.go(roundPath(operation.roundId));
    },
  };
}
