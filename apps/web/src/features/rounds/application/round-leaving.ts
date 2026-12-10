import type { PageNavigation } from "@/lib/page-navigation/contract/page-navigation";
import { ROUNDS_PATH } from "@/routes";
import {
  roundDisabledOperation,
  statusOperation,
} from "../domain/round-progress";
import { originPathOf, type RoundOrigin } from "../domain/round-routes";
import type { RoundRecordHub } from "./round-record-hub";
import type { UniqueIds } from "./unique-ids";

export type RoundLeaving = {
  // 入力を完了にし、ホームへ進む。
  completeRound(roundId: string): void;
  // 削除を積む(画面は移らない。一覧のカードからの削除)。
  deleteRound(roundId: string): void;
  // 削除を積み、遷移元(`origin`。ホームまたは履歴)へ置き換えて移る。
  deleteRoundAndLeave(roundId: string, origin: RoundOrigin): void;
};

// ラウンドを完了・削除する手続き。操作を記録へ追記し、端末への保存と送信を待たずに移る。
// 画面の移動は文書を読み込み直さないため、保存は移った後も続き、移った先はメモリの記録から描く。
export function createRoundLeaving(deps: {
  hub: Pick<RoundRecordHub, "append">;
  ids: Pick<UniqueIds, "next">;
  pageNavigation: Pick<PageNavigation, "go" | "replace">;
}): RoundLeaving {
  const { hub, ids, pageNavigation } = deps;

  function deleteRound(roundId: string) {
    void hub.append(roundId, roundDisabledOperation(roundId, ids.next()));
  }

  return {
    completeRound(roundId) {
      void hub.append(
        roundId,
        statusOperation(roundId, "completed", ids.next()),
      );
      pageNavigation.go(ROUNDS_PATH);
    },
    deleteRound,
    deleteRoundAndLeave(roundId, origin) {
      deleteRound(roundId);
      pageNavigation.replace(originPathOf(origin));
    },
  };
}
