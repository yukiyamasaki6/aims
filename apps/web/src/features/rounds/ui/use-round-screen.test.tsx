import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { createTestRounds } from "../application/round-record-test-helpers";
import {
  roundBase,
  roundCreated,
  roundUpdated,
} from "../domain/round-op-test-helpers";
import {
  baseAfterWriteback,
  baseBeforeWriteback,
} from "../domain/round-writeback-test-helpers";
import { roundStreamId } from "../domain/sync-events";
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

// 記録、窓口、取り直しは実物(端末の保存はメモリ)で、DBの取得だけを差し替える。
describe("端末の同期の世代が変わる、表示中の保存に無い完了のラウンド", () => {
  const generation = "11111111-1111-4111-8111-111111111111";
  const completed = (name: string, round: number) =>
    roundBase({ name, status: "completed", revisions: { round } });

  // 完了のラウンドを取得して表示した後、サーバーの世代が変わった詳細。
  async function shownBeforeRecovery() {
    const tab = createTestRounds({ savedFaces: seedTargetFaces() });
    await tab.hub.ready();
    tab.fetching.fetchRoundDetail.mockResolvedValue({
      status: "ok",
      data: {
        base: completed("復旧の前", 10),
        startedAt: 10,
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
    tab.fetching.fetchSyncGeneration.mockResolvedValue({
      status: "ok",
      data: generation,
    });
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
              { base: completed(name, 1), startedAt: 20, userId: "user-1" },
            ]),
          ),
          startedAt: 20,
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
    "一括の取り直しで、小さいrevisionでも表示が変わる($result)",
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

  it("最初の取り直しが失敗する間は復旧の前の内容を表示し、次の取り直しの成功で変わる", async () => {
    // Given
    const detail = await shownBeforeRecovery();
    detail.fetching.fetchRoundDetails.mockResolvedValueOnce({
      status: "error",
      reason: "failed",
    });
    await act(() => detail.refreshing.refreshAll());
    const afterFailure = detail.shownName();
    detail.fetchReturns([[ID, "復旧の後"]]);

    // When
    await act(() => detail.refreshing.refreshAll());

    // Then
    expect(afterFailure).toBe("復旧の前");
    expect(detail.shownName()).toBe("復旧の後");
  });
});

describe("所有者の番号を外した書き戻しの後の、表示中のラウンド(同期の世代は同じ)", () => {
  it("取り直すと、外れた所有者の番号と消えた矢を表示し、未送信の変更を残す", async () => {
    // Given
    const tab = createTestRounds({ savedFaces: seedTargetFaces() });
    await tab.hub.ready();
    tab.fetching.fetchRoundDetail.mockResolvedValue({
      status: "ok",
      data: { base: baseBeforeWriteback(), startedAt: 10, userId: "user-1" },
    });
    const screen = renderHook(() => useRoundScreen(ID), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <RoundWindowProvider roundWindow={tab.roundWindow}>
          {children}
        </RoundWindowProvider>
      ),
    });
    await waitFor(() => expect(screen.result.current.view.status).toBe("ok"));
    await act(async () => {
      await tab.hub.append(
        roundStreamId(ID),
        roundUpdated({
          eventId: "unsent",
          roundId: ID,
          changes: { name: "未送信の名前" },
        }),
      );
    });
    const shownState = () => {
      const { view } = screen.result.current;
      if (view.status !== "ok") throw new Error(view.status);
      const { owners, shots, roundConfig } = view.data.state;
      return {
        name: roundConfig.name,
        owners: owners.map((o) => [o.user_id, o.shooter_number]),
        shots: shots.map((s) => s.shot_number),
      };
    };
    const before = shownState();
    tab.fetching.fetchRoundDetails.mockResolvedValue({
      status: "ok",
      data: {
        rounds: new Map([
          [ID, { base: baseAfterWriteback(), startedAt: 20, userId: "user-1" }],
        ]),
        startedAt: 20,
        userId: "user-1",
      },
    });

    // When
    await act(() => tab.refreshing.refreshAll());

    // Then
    expect(before).toEqual({
      name: "未送信の名前",
      owners: [
        ["user-1", 1],
        ["user-2", 2],
      ],
      shots: [1, 2],
    });
    expect(shownState()).toEqual({
      name: "未送信の名前",
      owners: [
        ["user-1", 1],
        ["user-2", null],
      ],
      shots: [1],
    });
    expect(tab.hub.syncGeneration()).toBeNull();
    expect(
      tab.hub.record(roundStreamId(ID)).items.map((item) => item.eventId),
    ).toEqual(["unsent"]);
  });
});
