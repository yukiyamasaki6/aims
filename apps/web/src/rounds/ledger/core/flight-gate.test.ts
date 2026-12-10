import { describe, expect, it } from "vitest";
import { beginFlight, endFlight, IDLE_GATE } from ".";

describe("実行の門(beginFlight・endFlight)", () => {
  it("実行中でなければ、きっかけで実行を始める。実行中に重なるきっかけは、実行を始めず、完了後に1回だけやり直す印にする", () => {
    // Given
    const first = beginFlight(IDLE_GATE);

    // When
    const second = beginFlight(first.gate);
    const third = beginFlight(second.gate);

    // Then
    expect(first.run).toBe(true);
    expect([second.run, third.run]).toEqual([false, false]);
    expect(third.gate).toEqual({ running: true, again: true });
  });

  it("完了したときにやり直す印があれば1回やり直し、やり直しの最中に重なるきっかけも1回にまとめる", () => {
    // Given
    const marked = beginFlight(beginFlight(IDLE_GATE).gate).gate;

    // When
    const ended = endFlight(marked);
    const during = beginFlight(ended.gate);
    const endedAgain = endFlight(during.gate);

    // Then
    expect(ended).toEqual({
      gate: { running: true, again: false },
      again: true,
    });
    expect(during.run).toBe(false);
    expect(endedAgain.again).toBe(true);
  });

  it("やり直す印が無いまま完了すると、空の状態に戻る", () => {
    // Given
    const running = beginFlight(IDLE_GATE).gate;

    // When
    const ended = endFlight(running);

    // Then
    expect(ended).toEqual({ gate: IDLE_GATE, again: false });
  });
});
