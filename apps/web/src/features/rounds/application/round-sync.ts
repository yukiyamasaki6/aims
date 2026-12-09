import type { IdentityReader } from "@/features/auth";
import type { Connectivity } from "@/lib/connectivity/contract/connectivity";
import {
  beginFlight,
  endFlight,
  type FlightGate,
  IDLE_GATE,
} from "../domain/flight-gate";
import type { OpSender } from "./op-sender";
import type { RoundBaseRefreshing } from "./round-base-refreshing";
import type { RoundRecordHub } from "./round-record-hub";

// 画面が見える状態になったことの通知。
export type Visibility = {
  onVisible(listener: () => void): void;
};

// 同期の制御。起動で端末の記録と送信を始め、起動・通信の復帰・画面が見える状態になったときに、一括の取得を行う。
// 一括の取得は同時に1回までにし、実行中に届いた契機は、完了後に1回だけやり直す。
export function createRoundSync(deps: {
  hub: Pick<RoundRecordHub, "start">;
  sender: Pick<OpSender, "start">;
  refreshing: Pick<RoundBaseRefreshing, "refreshAll">;
  identityReader: IdentityReader;
  connectivity: Connectivity;
  visibility: Visibility;
}) {
  const { hub, sender, refreshing, identityReader, connectivity, visibility } =
    deps;
  let gate: FlightGate = IDLE_GATE;

  async function runRefreshAll() {
    let again = true;
    while (again) {
      try {
        await refreshing.refreshAll();
      } catch {
        // 失敗は次の契機で取り直す。投げたまま抜けると実行中のままになり、以後の契機で一括の取得を始めない。
      }
      const end = endFlight(gate);
      gate = end.gate;
      again = end.again;
    }
  }

  function requestRefreshAll() {
    const begin = beginFlight(gate);
    gate = begin.gate;
    if (begin.run) void runRefreshAll();
  }

  return {
    start() {
      hub.start(identityReader.read());
      sender.start();
      requestRefreshAll();
      connectivity.onOnline(requestRefreshAll);
      visibility.onVisible(requestRefreshAll);
    },
  };
}
