import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { createTestRounds } from "../application/round-record-test-helpers";
import { roundBase, roundCreated } from "../domain/round-op-test-helpers";
import { seedTargetFaces } from "../domain/target-face-test-helpers";
import { createFakeRoundWindow } from "./round-stores-test-helpers";
import { RoundWindowProvider } from "./rounds-context";
import { useRoundScreen } from "./use-round-screen";

const ID = "123e4567-e89b-12d3-a456-426614174000";

function setup(roundId: string) {
  const fake = createFakeRoundWindow();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RoundWindowProvider roundWindow={fake.roundWindow}>
      {children}
    </RoundWindowProvider>
  );
  return { fake, ...renderHook(() => useRoundScreen(roundId), { wrapper }) };
}

describe("useRoundScreen", () => {
  it("追記は、画面のラウンドIDの操作として窓口へ渡す", () => {
    // Given
    const { fake, result } = setup(ID);
    const operation = roundCreated();

    // When
    result.current.append(operation);

    // Then
    expect(fake.roundWindow.append).toHaveBeenCalledExactlyOnceWith(
      ID,
      operation,
    );
  });

  it("再試行は、画面のラウンドIDの取得として窓口へ頼む", () => {
    // Given
    const { fake, result } = setup(ID);

    // When
    result.current.retry();

    // Then
    expect(fake.roundWindow.retry).toHaveBeenCalledExactlyOnceWith(ID);
  });
});

// 記録、窓口、取り直し、端末の保存は実物で、DBの取得だけを差し替える。
describe("サーバーが戻った後の、表示中の入力中のラウンド", () => {
  const inProgress = (name: string) => roundBase({ name });

  // 入力中のラウンドを取得して表示した後、サーバーが戻った詳細。
  async function shownBeforeRecovery() {
    const tab = createTestRounds({ savedFaces: seedTargetFaces() });
    await tab.hub.ready();
    tab.fetching.fetchRoundDetail.mockResolvedValue({
      status: "ok",
      data: {
        base: inProgress("復旧の前"),
        userId: "user-1",
      },
    });
    const screen = renderHook(() => useRoundScreen(ID), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <RoundWindowProvider roundWindow={tab.roundWindow}>
          {children}
        </RoundWindowProvider>
      ),
    });
    await waitFor(() => expect(screen.result.current.view.status).toBe("ok"));
    const shownName = () => {
      const { view } = screen.result.current;
      return view.status === "ok"
        ? view.data.state.roundConfig.name
        : view.status;
    };
    const fetchReturns = (rounds: [string, string][]) =>
      tab.fetching.fetchRoundDetails.mockResolvedValue({
        status: "ok",
        data: {
          rounds: new Map(
            rounds.map(([id, name]) => [
              id,
              { base: inProgress(name), userId: "user-1" },
            ]),
          ),
          userId: "user-1",
        },
      });
    return { ...tab, shownName, fetchReturns };
  }

  it.each([
    {
      result: "返れば復旧の後の内容",
      rounds: [[ID, "復旧の後"]],
      shown: "復旧の後",
    },
    { result: "返らなければ削除済み", rounds: [], shown: "not-found" },
  ] satisfies { result: string; rounds: [string, string][]; shown: string }[])(
    "一括の取り直しで、サーバーの内容に表示が変わる($result)",
    async ({ rounds, shown }) => {
      // Given
      const detail = await shownBeforeRecovery();
      detail.fetchReturns(rounds);
      const before = detail.shownName();

      // When
      await act(() => detail.refreshing.refreshAll());

      // Then
      expect(before).toBe("復旧の前");
      expect(detail.shownName()).toBe(shown);
      expect(detail.fetching.fetchRoundDetails).toHaveBeenCalledWith([ID]);
    },
  );
});
