import { describe, expect, it } from "vitest";
import type { FetchResult } from "@/shared/fetching/fetch-result";
import type { HistoryPeople } from "./history-people";
import {
  isRefreshFailed,
  type RoundMemberFailure,
  type RoundMemberOperation,
  type RoundMemberOutcome,
  type RoundMemberRejection,
  roundMemberFailureOf,
  shareListOf,
  shareStateOf,
} from "./round-members";
import type { RoundOwner } from "./scorecard-types";

const owners: RoundOwner[] = [
  { user_id: "self", shooter_number: 1, name: "わたなべ" },
  { user_id: "aoki", shooter_number: null, name: "あおき" },
];

describe("shareStateOf", () => {
  it.each([
    ["所有者でない利用者", "ueda", "open"],
    ["追加を取り消せる所有者", "aoki", "cancellable"],
    ["ほかの所有者", "self", "shared"],
  ])("%s(%s)の状態は、%sになる", (_name, userId, expected) => {
    // Given

    // When
    const state = shareStateOf(userId, owners, ["aoki", "ueda"]);

    // Then
    expect(state).toBe(expected);
  });
});

describe("shareListOf", () => {
  const morning = {
    id: "team-morning",
    name: "朝練",
    members: [
      { id: "self", name: "わたなべ" },
      { id: "ueda", name: "うえだ" },
    ],
  };
  const night = {
    id: "team-night",
    name: "夜練",
    members: [
      { id: "self", name: "わたなべ" },
      { id: "aoki", name: "あおき" },
    ],
  };
  const peopleOf = (teams: HistoryPeople["teams"]): HistoryPeople => ({
    selfId: "self",
    teams,
  });
  const everyone = ["self", "ueda", "aoki"].sort();
  const idsOf = (list: ReturnType<typeof shareListOf>) => ({
    teamId: list.teamId,
    members: list.members.map((m) => m.id).sort(),
  });

  it("選んでいないとき、所属するチームが1つならそのチームを選び、そのメンバーを並べる", () => {
    // Given

    // When
    const list = shareListOf(peopleOf([morning]), undefined);

    // Then
    expect(list).toEqual({ teamId: "team-morning", members: morning.members });
  });

  it.each([
    ["選んでいないとき、所属するチームが複数なら", undefined],
    ["指定なしを選んでいるなら", null],
    ["選んだチームが所属に無いなら", "team-left"],
  ])("%s、指定なしにして全てのチームのメンバーを並べる", (_name, teamId) => {
    // Given

    // When
    const list = shareListOf(peopleOf([morning, night]), teamId);

    // Then
    expect(idsOf(list)).toEqual({ teamId: null, members: everyone });
  });

  it("チームを選んでいるなら、そのチームのメンバーを並べる", () => {
    // Given

    // When
    const list = shareListOf(peopleOf([morning, night]), "team-night");

    // Then
    expect(list).toEqual({ teamId: "team-night", members: night.members });
  });
});

const applied: RoundMemberOutcome["write"] = {
  status: "ok",
  data: { applied: true },
};
const rejected = (
  reason: RoundMemberRejection,
): RoundMemberOutcome["write"] => ({
  status: "ok",
  data: { applied: false, reason },
});
const refreshed: FetchResult<null> = { status: "ok", data: null };
const offline = { status: "offline" } as const;
const failed = { status: "error" } as const;

const OPERATIONS: readonly RoundMemberOperation[] = [
  "addOwner",
  "cancelAddition",
  "setNumber",
  "leave",
];

// 所有者の操作ごとに、呼び出しと取り直しの結果から示す失敗の種類。
describe("roundMemberFailureOf", () => {
  describe.each(OPERATIONS)("操作が%sのとき", (operation) => {
    it("呼び出しが通信できなければ、通信できないことを示す", () => {
      // Given

      // When
      const kind = roundMemberFailureOf(operation, {
        write: offline,
        refresh: null,
      });

      // Then
      expect(kind).toBe("offline");
    });

    it("呼び出しが届かない・サーバーの失敗なら、取り直しが通信できなくても、その操作の失敗を示す", () => {
      // Given

      // When
      const kinds = [refreshed, offline, null].map((refresh) =>
        roundMemberFailureOf(operation, { write: failed, refresh }),
      );

      // Then
      expect(kinds).toEqual(Array(3).fill(`${operation}Failed`));
    });

    it("MISSINGで画面が残れば、未送信のラウンドであることを示し、取り直しの「見つからない」は失敗にしない", () => {
      // Given

      // When
      const kinds = [refreshed, { status: "not-found" } as const].map(
        (refresh) =>
          roundMemberFailureOf(operation, {
            write: rejected("MISSING"),
            refresh,
          }),
      );

      // Then
      expect(kinds).toEqual(["unsent", "unsent"]);
    });

    it("成功と、ラウンドの削除(DISABLED)は、何も示さない", () => {
      // Given

      // When
      const kinds = [applied, rejected("DISABLED")].map((write) =>
        roundMemberFailureOf(operation, { write, refresh: refreshed }),
      );

      // Then
      expect(kinds).toEqual([null, null]);
    });
  });

  it.each<[RoundMemberOperation, RoundMemberRejection, RoundMemberFailure]>([
    ["addOwner", "FORBIDDEN", "addOwnerFailed"],
    ["cancelAddition", "NOT_OWNER", "cancelAdditionFailed"],
    ["cancelAddition", "NOT_ADDER", "cancelAdditionFailed"],
    ["cancelAddition", "EXPIRED", "cancelAdditionFailed"],
    ["setNumber", "NOT_OWNER", "setNumberFailed"],
    ["leave", "UNSENT_RECORDS", "unsentRecords"],
  ])("%sが%sで効かなければ、%sを示す", (operation, reason, expected) => {
    // Given

    // When
    const kind = roundMemberFailureOf(operation, {
      write: rejected(reason),
      refresh: refreshed,
    });

    // Then
    expect(kind).toBe(expected);
  });

  it("抜けるの後の取り直しが通信できない・失敗なら、効かなかった理由より先に、通信できないこと・抜けるの失敗を示す", () => {
    // Given

    // When
    const kinds = [offline, failed].map((refresh) =>
      roundMemberFailureOf("leave", { write: rejected("MISSING"), refresh }),
    );

    // Then
    expect(kinds).toEqual(["offline", "leaveFailed"]);
  });

  it.each<RoundMemberOperation>(["addOwner", "cancelAddition", "setNumber"])(
    "%sの後の取り直しが通信できない・失敗なら、操作の失敗は示さず、取り直しの失敗とする",
    (operation) => {
      // Given

      // When
      const results = [offline, failed].map((refresh) => {
        const outcome = { write: applied, refresh };
        return [
          roundMemberFailureOf(operation, outcome),
          isRefreshFailed(outcome),
        ];
      });

      // Then
      expect(results).toEqual([
        [null, true],
        [null, true],
      ]);
    },
  );

  it("取り直しの成功・「見つからない」・取り直していないことは、取り直しの失敗にしない", () => {
    // Given

    // When
    const results = [refreshed, { status: "not-found" } as const, null].map(
      (refresh) => isRefreshFailed({ write: applied, refresh }),
    );

    // Then
    expect(results).toEqual([false, false, false]);
  });

  it.each<RoundMemberOperation>(["setNumber", "leave"])(
    "%sのFORBIDDEN(呼び出し元が所有者でない)は、画面が切り替わるため何も示さない",
    (operation) => {
      // Given

      // When
      const kind = roundMemberFailureOf(operation, {
        write: rejected("FORBIDDEN"),
        refresh: refreshed,
      });

      // Then
      expect(kind).toBeNull();
    },
  );
});
