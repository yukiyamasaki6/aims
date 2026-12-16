import { vi } from "vitest";
import type { Start } from "./flow";
import type { ScreenView } from "./screen-view";

// 画面の約束の偽。手続きのテストが使う。
// 開始の命令と出来事を実物の集約(reducer)で適用し、observedStateは適用した直後の値を返す(最終状態の観測用。画面の約束には無い)。
// 再現するのは、描画の間に挟まれた呼び出しの規則だけ。実物(useScreenView)の`begin`は描画済みの状態に適用し、同じタスクの2回目も1回目の結果を見ないが、偽の`begin`は直前の結果に適用する。この差は`use-screen-view.test`が持つ。
// 送られた出来事(events)と、チェックのやり直し(resetCheck)を記録する。
export function screenHarness<State, Event extends { type: string }>(
  reducer: (state: State, event: Event) => State,
) {
  const events: Event[] = [];
  const resetCheck = vi.fn();
  const viewOf = (
    initial: State,
  ): ScreenView<State, Event> & { readonly observedState: State } => {
    let current = initial;
    return {
      get observedState() {
        return current;
      },
      begin<Request>(command: (state: State) => Start<State, Request>) {
        const start = command(current);
        current = start.state;
        return start.request;
      },
      dispatch: (event) => {
        events.push(event);
        current = reducer(current, event);
      },
      resetCheck,
    };
  };
  return { events, resetCheck, viewOf };
}
