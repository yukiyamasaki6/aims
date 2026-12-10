import { describe, expect, it } from "vitest";
import {
  FRAME_PATHS,
  FRAME_REWRITES,
  frameHtmlOf,
  framePathOf,
  roundPath,
  SCREEN_ROUTES,
  teamPath,
} from "./routes";

describe("経路の表から導くもの", () => {
  it("枠の一覧は、枠を持つ行の枠を表の順に並べたものである", () => {
    expect(FRAME_PATHS).toEqual([
      "/rounds",
      "/rounds/history",
      "/rounds/new",
      "/rounds/_",
      "/teams",
      "/teams/new",
      "/teams/_",
    ]);
  });

  it("書き換えは、IDを含む画面の経路を、その枠へ向ける", () => {
    expect(FRAME_REWRITES).toEqual([
      { source: "/rounds/:id", destination: "/rounds/_" },
      { source: "/teams/:id", destination: "/teams/_" },
    ]);
  });

  it("枠を持つ行の枠は、URLの型の`:名前`を枠のIDに替えたものである", () => {
    for (const route of SCREEN_ROUTES) {
      if (route.frame === null) continue;
      expect(route.frame).toBe(route.pattern.replace(/:\w+/g, "_"));
    }
  });

  it("枠のHTMLの名前は、先頭の区切りを除いた経路に.htmlを付けたものである", () => {
    expect(frameHtmlOf("/rounds/_")).toBe("rounds/_.html");
  });
});

describe("framePathOf", () => {
  it.each([
    ["/rounds", "/rounds"],
    ["/rounds/history", "/rounds/history"],
    ["/rounds/new", "/rounds/new"],
    ["/rounds/_", "/rounds/_"],
    ["/rounds/abc-123", "/rounds/_"],
    ["/teams", "/teams"],
    ["/teams/new", "/teams/new"],
    ["/teams/abc-123", "/teams/_"],
  ])("%sは、枠%sに写る", (pathname, frame) => {
    expect(framePathOf(pathname)).toBe(frame);
  });

  it.each([
    "/",
    "/signin",
    "/rounds/",
    "/rounds/abc/def",
    "/teams/abc/",
    "/unknown",
    "",
  ])("%sは、枠を持たない", (pathname) => {
    expect(framePathOf(pathname)).toBeNull();
  });
});

describe("URLを作る関数", () => {
  it("詳細の経路は、履歴から開くときだけ遷移元のクエリを付ける", () => {
    expect(roundPath("r1")).toBe("/rounds/r1");
    expect(roundPath("r1", "history")).toBe("/rounds/r1?from=history");
    expect(roundPath("r1", "other")).toBe("/rounds/r1");
  });

  it("チームの画面の経路は、チームのIDを1区切りとして持つ", () => {
    expect(teamPath("t1")).toBe("/teams/t1");
  });
});
