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
    // Given
    const framed = SCREEN_ROUTES.filter((route) => route.frame !== null);

    // When
    const expected = framed.map((route) =>
      route.pattern.replace(/:\w+/g, FRAME_ID),
    );

    // Then
    expect(framed.map((route) => route.frame)).toEqual(expected);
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
    // Given

    // When
    const result = framePathOf(pathname);

    // Then
    expect(result).toBe(frame);
  });

  it.each(["/", "/rounds/", "/rounds/abc/def", "/teams/abc/", "/unknown"])(
    "%sは、枠を持たない",
    (pathname) => {
      // Given

      // When
      const result = framePathOf(pathname);

      // Then
      expect(result).toBeNull();
    },
  );
});

describe("URLを作る関数", () => {
  it("詳細の経路は、遷移元を渡さなければクエリを持たない", () => {
    // Given

    // When
    const path = roundPath("r1");

    // Then
    expect(path).toBe("/rounds/r1");
  });

  it("詳細の経路は、渡した遷移元のパスを、クエリを含むまま`from`の値にする", () => {
    // Given

    // When
    const path = roundPath("r1", "/rounds/history?return=1");

    // Then
    const url = new URL(path, "http://localhost");
    expect(url.pathname).toBe("/rounds/r1");
    expect([...url.searchParams]).toEqual([
      ["from", "/rounds/history?return=1"],
    ]);
  });

  it("参加の直後の詳細の経路は、参加の印を付ける", () => {
    // Given

    // When
    const path = roundPath("r1", undefined, true);

    // Then
    expect(path).toBe("/rounds/r1?assign=1");
  });

  it.each([
    ["ラウンド", roundInvitePath, "/rounds/join?invite="],
    ["チーム", teamInvitePath, "/teams/join?invite="],
  ])(
    "%sの招待の経路は、参加の画面の経路に招待コードを1つの値として載せる",
    (_name, pathOf, prefix) => {
      // Given

      // When
      const paths = [pathOf("0123456789AB"), pathOf("a&b#c")];

      // Then
      expect(paths).toEqual([`${prefix}0123456789AB`, `${prefix}a%26b%23c`]);
    },
  );

  it("チームの画面の経路は、チームのIDを1区切りとして持つ", () => {
    // Given

    // When
    const path = teamPath("t1");

    // Then
    expect(path).toBe("/teams/t1");
  });
});
