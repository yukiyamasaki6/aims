import { describe, expect, it } from "vitest";
import type { RoundOwner } from "../rules";
import {
  codeFailureOf,
  type MemberFailure,
  type MemberOperation,
  type MemberOutcome,
  type MemberRejection,
  memberFailureOf,
  ownersWithNumber,
} from "./member-outcome";

const applied: MemberOutcome["write"] = {
  status: "ok",
  data: { applied: true },
};
const rejected = (reason: MemberRejection): MemberOutcome["write"] => ({
  status: "ok",
  data: { applied: false, reason },
});
const offlineWrite = { status: "offline" } as const;
const failedWrite = { status: "error" } as const;

const OPERATIONS: readonly MemberOperation[] = ["setNumber", "leave"];

// 所有者の操作ごとに、呼び出しの結果から示す失敗の種類。
describe("memberFailureOf", () => {
  describe.each(OPERATIONS)("操作が%sのとき", (operation) => {
    it("呼び出しが通信できなければ、通信できないことを示す", () => {
      // Given

      // When
      const kind = memberFailureOf(operation, { write: offlineWrite });

      // Then
      expect(kind).toBe("offline");
    });

    it("呼び出しが届かない・サーバーの失敗なら、その操作の失敗を示す", () => {
      // Given

      // When
      const kind = memberFailureOf(operation, { write: failedWrite });

      // Then
      expect(kind).toBe(`${operation}Failed`);
    });

    it("MISSINGなら、未送信のラウンドであることを示す", () => {
      // Given

      // When
      const kind = memberFailureOf(operation, { write: rejected("MISSING") });

      // Then
      expect(kind).toBe("unsent");
    });

    it("成功と、ラウンドの削除(DISABLED)は、何も示さない", () => {
      // Given

      // When
      const kinds = [applied, rejected("DISABLED")].map((write) =>
        memberFailureOf(operation, { write }),
      );

      // Then
      expect(kinds).toEqual([null, null]);
    });
  });

  it.each<[MemberOperation, MemberRejection, MemberFailure]>([
    ["setNumber", "NOT_OWNER", "setNumberFailed"],
    ["leave", "UNSENT_RECORDS", "unsentRecords"],
  ])("%sが%sで効かなければ、%sを示す", (operation, reason, expected) => {
    // Given

    // When
    const kind = memberFailureOf(operation, { write: rejected(reason) });

    // Then
    expect(kind).toBe(expected);
  });

  it.each<MemberOperation>(["setNumber", "leave"])(
    "%sのFORBIDDEN(呼び出し元が所有者でない)は、画面が切り替わるため何も示さない",
    (operation) => {
      // Given

      // When
      const kind = memberFailureOf(operation, { write: rejected("FORBIDDEN") });

      // Then
      expect(kind).toBeNull();
    },
  );
});

describe("ownersWithNumber", () => {
  // 番号1と2は持ち主があり、鈴木は番号を持たない。番号3と4は空きである。
  const numbered: RoundOwner[] = [
    { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
    { user_id: "user-2", shooter_number: 2, name: "佐藤" },
    { user_id: "user-3", shooter_number: null, name: "鈴木" },
  ];

  it("ほかの所有者が持つ番号を指定すると、対象がその番号になり、前の所有者は番号なしになる", () => {
    // Given

    // When
    const next = ownersWithNumber(numbered, "user-3", 2);

    // Then
    expect(next.map((o) => [o.user_id, o.shooter_number])).toEqual([
      ["user-1", 1],
      ["user-2", null],
      ["user-3", 2],
    ]);
  });

  it("nullを指定すると、対象だけが番号なしになる", () => {
    // Given

    // When
    const next = ownersWithNumber(numbered, "user-2", null);

    // Then
    expect(next.map((o) => [o.user_id, o.shooter_number])).toEqual([
      ["user-1", 1],
      ["user-2", null],
      ["user-3", null],
    ]);
  });
});

describe("codeFailureOf", () => {
  it.each([
    ["通信できない", { status: "offline" }, "offline"],
    ["失敗", { status: "error" }, "failed"],
    ["成功", { status: "ok", data: "done" }, null],
    [
      "権限がない無効化(取り直した状態を示す)",
      { status: "ok", data: "forbidden" },
      null,
    ],
  ] as const)("%sは%sにする", (_name, write, expected) => {
    // Given
    // When
    const failure = codeFailureOf({ write, code: null });
    // Then
    expect(failure).toBe(expected);
  });
});
