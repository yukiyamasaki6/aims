import { describe, expect, it, vi } from "vitest";
import { createFakeSessionReader } from "@/features/auth/application/session-reader-test-helpers";
import { createManualClock } from "@/lib/clock/manual-clock-test-helpers";
import { createFakeConnectivity } from "@/lib/connectivity/fake-connectivity-test-helpers";
import { createFakePageNavigation } from "@/lib/page-navigation/fake-page-navigation-test-helpers";
import { createContentFetcher } from "@/shared/fetching/content-fetcher";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { DetailResult } from "../domain/fetch-status";
import type { HistoryPeople } from "../domain/history-people";
import { roundMemberFailureOf } from "../domain/round-members";
import { shotRecorded } from "../domain/round-op-test-helpers";
import { EMPTY_RECORD, type RoundRecord } from "../domain/round-record";
import { originPathOf } from "../domain/round-routes";
import {
  createRoundMemberCommands,
  type RoundMemberCommands,
  type RoundMemberGateway,
} from "./round-member-commands";

const ROUND = "round-1";
const STREAM = ROUND;

const people: HistoryPeople = {
  selfId: "user-1",
  teams: [],
};
const applied = { status: "ok", data: { applied: true } } as const;
// 取得の手続きを通した書き込みの結果。成功には、取得に使ったセッションの利用者が添えられる。
const appliedWrite = { ...applied, userId: "user-1" };
const ok: FetchResult<null> = { status: "ok", data: null };
const failedFetch = { status: "error" } as const;

// このタブの記録。`confirmedFields`を省くと未確定の操作になる。
const recordWith = (confirmedFields?: string[] | null): RoundRecord => ({
  base: undefined,
  items: [
    {
      eventId: "e-1",
      operation: shotRecorded(),
      confirmedFields,
    },
  ],
});
function setup() {
  const connectivity = createFakeConnectivity();
  const content = createContentFetcher({
    sessionReader: createFakeSessionReader().sessionReader,
    connectivity,
    clock: createManualClock(),
  });
  const gateway = {
    addOwner: vi.fn<RoundMemberGateway["addOwner"]>(async () => applied),
    cancellableOwnerIds: vi.fn<RoundMemberGateway["cancellableOwnerIds"]>(
      async () => ({ status: "ok", data: ["user-2"] }),
    ),
    cancelAddition: vi.fn<RoundMemberGateway["cancelAddition"]>(
      async () => applied,
    ),
    setNumber: vi.fn<RoundMemberGateway["setNumber"]>(async () => applied),
    leave: vi.fn<RoundMemberGateway["leave"]>(async () => applied),
  };
  const refreshRound = vi.fn(
    async (_roundId: string): Promise<DetailResult<null>> => ok,
  );
  const fetchHistoryPeople = vi.fn(
    async (): Promise<FetchResult<HistoryPeople>> => ({
      status: "ok",
      data: people,
    }),
  );
  const record = vi.fn((_roundId: string): RoundRecord => EMPTY_RECORD);
  const { pageNavigation, replace } = createFakePageNavigation();
  const clear = vi.fn();
  const commands = createRoundMemberCommands({
    content,
    gateway,
    fetching: { fetchHistoryPeople },
    refreshing: { refreshRound },
    pageNavigation,
    historyPagesMemory: { clear },
    hub: { record },
  });
  return {
    commands,
    connectivity,
    gateway,
    refreshRound,
    fetchHistoryPeople,
    record,
    replace,
    clear,
  };
}

type Rig = ReturnType<typeof setup>;

const OWNER_CHANGES = [
  ["追加", "addOwner", (c: RoundMemberCommands) => c.addOwner(ROUND, "user-2")],
  [
    "追加の取り消し",
    "cancelAddition",
    (c: RoundMemberCommands) => c.cancelAddition(ROUND, "user-2"),
  ],
] as const;

const LEAVES = [
  [
    "詳細から抜ける",
    (c: RoundMemberCommands) => c.leave(ROUND, "home", () => true),
  ],
  ["一覧から抜ける", (c: RoundMemberCommands) => c.leaveInPlace(ROUND)],
] as const;

describe("createRoundMemberCommands", () => {
  describe("load", () => {
    it("ラウンドを取り直し、チームのメンバーと追加を取り消せる所有者を返す", async () => {
      // Given
      const rig = setup();

      // When
      const result = await rig.commands.load(ROUND);

      // Then
      expect(result).toEqual({
        status: "ok",
        data: { people, cancellableIds: ["user-2"] },
      });
      expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith(ROUND);
      expect(rig.gateway.cancellableOwnerIds).toHaveBeenCalledWith(ROUND);
    });

    it("ラウンドの取り直しが通信できない・失敗・例外なら、取得の失敗を返し、「見つからない」なら取得は成功にする", async () => {
      // Given
      const rig = setup();
      rig.refreshRound
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce(failedFetch)
        .mockRejectedValueOnce(new Error("refresh"))
        .mockResolvedValueOnce({ status: "not-found" });

      // When
      const results = [];
      for (let i = 0; i < 4; i++) results.push(await rig.commands.load(ROUND));

      // Then
      expect(results.map((result) => result.status)).toEqual([
        "offline",
        "error",
        "error",
        "ok",
      ]);
    });

    it.each([
      [
        "チームのメンバーの取得",
        (rig: Rig) =>
          rig.fetchHistoryPeople.mockResolvedValue({ status: "offline" }),
        { status: "offline" },
      ],
      [
        "追加を取り消せる所有者の取得",
        (rig: Rig) =>
          rig.gateway.cancellableOwnerIds.mockResolvedValue({
            status: "failed",
          }),
        failedFetch,
      ],
    ])("%sが失敗すれば、その失敗を返す", async (_name, fail, expected) => {
      // Given
      const rig = setup();
      fail(rig);

      // When
      const result = await rig.commands.load(ROUND);

      // Then
      expect(result).toEqual(expected);
    });
  });

  describe.each(OWNER_CHANGES)("所有者の%s", (_name, method, run) => {
    it("適用されたら、ラウンドを取り直し、記憶した点数一覧を捨て、追加を取り消せる所有者を返す", async () => {
      // Given
      const rig = setup();

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(rig.gateway[method]).toHaveBeenCalledExactlyOnceWith(
        ROUND,
        "user-2",
      );
      expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith(ROUND);
      expect(rig.clear).toHaveBeenCalledTimes(1);
      expect(outcome).toEqual({
        write: appliedWrite,
        refresh: ok,
        cancellableIds: ["user-2"],
      });
    });

    it("呼び出しが通信できなければ、取り直しも点数一覧の破棄もしない", async () => {
      // Given
      const rig = setup();
      rig.gateway[method].mockImplementation(async () => {
        rig.connectivity.goOffline();
        return { status: "comm-failure" };
      });

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(outcome).toEqual({ write: { status: "offline" }, refresh: null });
      expect(rig.refreshRound).not.toHaveBeenCalled();
      expect(rig.clear).not.toHaveBeenCalled();
    });

    it("サーバーの失敗でも、ラウンドを取り直し、記憶した点数一覧を捨てる", async () => {
      // Given
      const rig = setup();
      rig.gateway[method].mockResolvedValue({ status: "failed" });

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(outcome.write).toEqual(failedFetch);
      expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith(ROUND);
      expect(rig.clear).toHaveBeenCalledTimes(1);
    });

    it("取り直しが失敗すれば、追加を取り消せる所有者を取得し直さない", async () => {
      // Given
      const rig = setup();
      rig.refreshRound.mockRejectedValue(new Error("refresh"));

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(outcome).toEqual({ write: appliedWrite, refresh: failedFetch });
      expect(rig.gateway.cancellableOwnerIds).not.toHaveBeenCalled();
    });

    it("追加を取り消せる所有者の取得だけが失敗すれば、その失敗を取り直しの結果にする", async () => {
      // Given
      const rig = setup();
      rig.gateway.cancellableOwnerIds.mockResolvedValue({ status: "failed" });

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(outcome).toEqual({ write: appliedWrite, refresh: failedFetch });
    });
  });

  describe("射手の番号の変更", () => {
    it("番号を外す指定を渡して、取り直しを待って返し、記憶した点数一覧は捨てない", async () => {
      // Given
      const rig = setup();
      const refreshing = Promise.withResolvers<FetchResult<null>>();
      rig.refreshRound.mockReturnValue(refreshing.promise);
      let settled = false;

      // When
      const pending = rig.commands.setNumber(ROUND, "user-2", null);
      void pending.then(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(rig.refreshRound).toHaveBeenCalled());
      const settledBeforeRefresh = settled;
      refreshing.resolve(ok);
      const outcome = await pending;

      // Then
      expect(rig.gateway.setNumber).toHaveBeenCalledExactlyOnceWith(
        ROUND,
        "user-2",
        null,
      );
      expect(settledBeforeRefresh).toBe(false);
      expect(outcome).toEqual({ write: appliedWrite, refresh: ok });
      expect(rig.clear).not.toHaveBeenCalled();
    });
  });

  describe.each(LEAVES)("%sときの送信待ち", (_name, run) => {
    it("このタブの記録に未確定の操作があるなら、抜けるを呼ばず、未送信の記録があることを返す", async () => {
      // Given
      const rig = setup();
      rig.record.mockReturnValue(recordWith());

      // When
      const outcome = await run(rig.commands);

      // Then
      expect(outcome).toEqual({
        write: {
          status: "ok",
          data: { applied: false, reason: "UNSENT_RECORDS" },
        },
        refresh: null,
      });
      expect(rig.gateway.leave).not.toHaveBeenCalled();
    });

    it.each([
      [
        "確定済みの操作だけがある",
        (rig: Rig) => {
          rig.record.mockReturnValue(recordWith(null));
        },
      ],
      [
        "ほかのラウンドの未送信の操作だけがある",
        (rig: Rig) => {
          rig.record.mockImplementation((roundId) =>
            roundId === STREAM ? EMPTY_RECORD : recordWith(),
          );
        },
      ],
    ])("%sなら、抜けるを呼ぶ", async (_case, arrange) => {
      // Given
      const rig = setup();
      arrange(rig);

      // When
      await run(rig.commands);

      // Then
      expect(rig.gateway.leave).toHaveBeenCalledExactlyOnceWith(ROUND);
    });
  });

  describe("詳細から抜ける", () => {
    it("成功したら、記憶した点数一覧を捨て、遷移元へ置き換えて移ってから取り直しを始め、取り直しを待たずに終わる", async () => {
      // Given
      const rig = setup();
      rig.refreshRound.mockReturnValue(new Promise<never>(() => {}));

      // When
      const outcome = await rig.commands.leave(ROUND, "history", () => true);

      // Then
      expect(outcome).toEqual({ write: appliedWrite, refresh: null });
      expect(rig.clear).toHaveBeenCalledTimes(1);
      expect(rig.replace).toHaveBeenCalledExactlyOnceWith(
        originPathOf("history"),
      );
      expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith(ROUND);
      expect(rig.replace.mock.invocationCallOrder[0]).toBeLessThan(
        rig.refreshRound.mock.invocationCallOrder[0],
      );
    });

    it("成功しても、画面が残っていなければ移らない", async () => {
      // Given
      const rig = setup();

      // When
      await rig.commands.leave(ROUND, "home", () => false);

      // Then
      expect(rig.replace).not.toHaveBeenCalled();
    });

    it.each([["サーバーの失敗", { status: "failed" }]] as const)(
      "%sなら、移らず、記憶した点数一覧も捨てず、取り直す",
      async (_case, response) => {
        // Given
        const rig = setup();
        rig.gateway.leave.mockResolvedValue(response);

        // When
        await rig.commands.leave(ROUND, "home", () => true);

        // Then
        expect(rig.replace).not.toHaveBeenCalled();
        expect(rig.clear).not.toHaveBeenCalled();
        expect(rig.refreshRound).toHaveBeenCalledExactlyOnceWith(ROUND);
      },
    );

    it("通信できなければ、移らず、記憶した点数一覧も捨てず、取り直さない", async () => {
      // Given
      const rig = setup();
      rig.connectivity.goOffline();

      // When
      const outcome = await rig.commands.leave(ROUND, "home", () => true);

      // Then
      expect(outcome).toEqual({ write: { status: "offline" }, refresh: null });
      expect(rig.replace).not.toHaveBeenCalled();
      expect(rig.clear).not.toHaveBeenCalled();
      expect(rig.refreshRound).not.toHaveBeenCalled();
    });
  });

  describe("一覧から抜ける", () => {
    it("成功したら、移らず、取り直しを待ってから、取り直しの失敗も示さない結果で終わる", async () => {
      // Given
      const rig = setup();
      const refreshing = Promise.withResolvers<FetchResult<null>>();
      rig.refreshRound.mockReturnValue(refreshing.promise);
      let settled = false;

      // When
      const pending = rig.commands.leaveInPlace(ROUND);
      void pending.then(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(rig.refreshRound).toHaveBeenCalled());
      const settledBeforeRefresh = settled;
      refreshing.reject(new Error("refresh"));
      const outcome = await pending;

      // Then
      expect(settledBeforeRefresh).toBe(false);
      expect(roundMemberFailureOf("leave", outcome)).toBeNull();
      expect(rig.replace).not.toHaveBeenCalled();
      expect(rig.clear).toHaveBeenCalledTimes(1);
    });
  });
});
