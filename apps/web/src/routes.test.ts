import { describe, expect, it } from "vitest";
import {
  FRAME_ID,
  FRAME_PATHS,
  FRAME_REWRITES,
  framePathOf,
  roundInvitePath,
  roundPath,
  SCREEN_ROUTES,
  teamInvitePath,
  teamPath,
} from "./routes";

describe("経路の表から導くもの", () => {
  it("枠の一覧は、枠を持つ行の枠を、重複なく全て含み、各枠はその枠自身に写る", () => {
    // Given
    const frames = SCREEN_ROUTES.flatMap((route) =>
      route.frame === null ? [] : [route.frame],
    );

    // When
    const listed = new Set(FRAME_PATHS);

    // Then
    expect(FRAME_PATHS).toHaveLength(listed.size);
    expect(listed).toEqual(new Set(frames));
    for (const frame of FRAME_PATHS) {
      expect(framePathOf(frame)).toBe(frame);
    }
  });

  it("書き換えは、IDを含む画面の経路だけを、その枠へ向け、IDが何でも向け先は変わらない", () => {
    // Given
    const withId = SCREEN_ROUTES.filter(
      (route) => route.frame !== null && route.pattern.includes(":"),
    );

    // When
    const sources = FRAME_REWRITES.map((rewrite) => rewrite.source);

    // Then
    expect(sources.sort()).toEqual(withId.map((route) => route.pattern).sort());
    for (const rewrite of FRAME_REWRITES) {
      for (const id of ["abc-123", "x"]) {
        const concrete = rewrite.source.replace(/:\w+/g, id);
        expect(framePathOf(concrete)).toBe(rewrite.destination);
      }
    }
  });

  it("枠を持つ行の枠は、URLの型の`:名前`を枠のIDに替えたものである", () => {
    for (const route of SCREEN_ROUTES) {
      if (route.frame === null) continue;
      expect(route.frame).toBe(route.pattern.replace(/:\w+/g, FRAME_ID));
    }
  });
});

describe("framePathOf", () => {
  it.each([
    ["/signin", "/signin"],
    ["/rounds", "/rounds"],
    ["/rounds/history", "/rounds/history"],
    ["/rounds/new", "/rounds/new"],
    ["/rounds/join", "/rounds/join"],
    ["/rounds/_", "/rounds/_"],
    ["/rounds/abc-123", "/rounds/_"],
    ["/teams", "/teams"],
    ["/teams/join", "/teams/join"],
    ["/teams/abc-123", "/teams/_"],
  ])("%sは、枠%sに写る", (pathname, frame) => {
    expect(framePathOf(pathname)).toBe(frame);
  });

  it.each(["/", "/rounds/", "/rounds/abc/def", "/teams/abc/", "/unknown"])(
    "%sは、枠を持たない",
    (pathname) => {
      expect(framePathOf(pathname)).toBeNull();
    },
  );
});

describe("URLを作る関数", () => {
  it("詳細の経路は、履歴から開くときだけ遷移元のクエリを付ける", () => {
    expect(roundPath("r1")).toBe("/rounds/r1");
    expect(roundPath("r1", "history")).toBe("/rounds/r1?from=history");
    expect(roundPath("r1", "other")).toBe("/rounds/r1");
  });

  it("参加の直後の詳細の経路は、参加の印を付ける", () => {
    expect(roundPath("r1", undefined, true)).toBe("/rounds/r1?assign=1");
  });

  it.each([
    ["ラウンド", roundInvitePath, "/rounds/join?invite="],
    ["チーム", teamInvitePath, "/teams/join?invite="],
  ])(
    "%sの招待の経路は、参加の画面の経路に招待コードを1つの値として載せる",
    (_name, pathOf, prefix) => {
      expect(pathOf("0123456789AB")).toBe(`${prefix}0123456789AB`);
      expect(pathOf("a&b#c")).toBe(`${prefix}a%26b%23c`);
    },
  );

  it("チームの画面の経路は、チームのIDを1区切りとして持つ", () => {
    expect(teamPath("t1")).toBe("/teams/t1");
  });
});
