import { describe, expect, it } from "vitest";
import {
  destinationOf,
  isProtectedPath,
  redirectFor,
  signInHref,
} from "./auth-routes";
import { HOME_PATH, SCREEN_ROUTES, SIGN_IN_PATH } from "./routes";

// 保護の範囲に入らない、公開の画面の行。新しい根を表に足したときは、保護の範囲(auth-routes.ts)を直すか、ここに名前で挙げる。
const PUBLIC_PATTERNS: string[] = [HOME_PATH, SIGN_IN_PATH];

// URLの型の`:名前`を、具体的な1区切りに替えた経路。
function samplePathOf(pattern: string): string {
  return pattern.replace(/:\w+/g, "sample-id");
}

describe("経路の表と保護の範囲の照合", () => {
  it.each(SCREEN_ROUTES.map((route) => [route.pattern]))(
    "%sは、保護の範囲に入るか、公開の画面として名前で挙げてある",
    (pattern) => {
      const isPublic = PUBLIC_PATTERNS.includes(pattern);
      expect(isProtectedPath(samplePathOf(pattern))).toBe(!isPublic);
    },
  );

  it.each(
    SCREEN_ROUTES.filter(
      (route) => !PUBLIC_PATTERNS.includes(route.pattern),
    ).map((route) => [route.pattern]),
  )("保護の範囲の%sは、サインインの後の戻り先として許される", (pattern) => {
    const path = samplePathOf(pattern);
    expect(destinationOf(path)).toBe(path);
  });

  it("公開の画面として挙げた行は、全て表にある", () => {
    const patterns: string[] = SCREEN_ROUTES.map((route) => route.pattern);
    expect(PUBLIC_PATTERNS.filter((p) => !patterns.includes(p))).toEqual([]);
  });
});

describe("isProtectedPath", () => {
  it.each([
    ["/rounds", true],
    ["/rounds/x/y", true],
    ["/teams/new", true],
    ["/roundsx", false],
    ["/", false],
    ["/signin", false],
  ])("%sの保護は%s", (pathname, expected) => {
    expect(isProtectedPath(pathname)).toBe(expected);
  });
});

describe("destinationOf", () => {
  it("遷移元が無いか許されないときは、ラウンドのホームへ送る", () => {
    expect(destinationOf(null)).toBe("/rounds");
    expect(destinationOf("/signin")).toBe("/rounds");
    expect(destinationOf("//evil.example/rounds")).toBe("/rounds");
    expect(destinationOf("/\\evil.example/rounds")).toBe("/rounds");
    expect(destinationOf("https://evil.example/rounds")).toBe("/rounds");
    expect(destinationOf("http://[")).toBe("/rounds");
  });

  it("保護の範囲の遷移元は、クエリとハッシュを保って送る", () => {
    expect(destinationOf("/rounds/r1?from=history#settings")).toBe(
      "/rounds/r1?from=history#settings",
    );
  });
});

describe("signInHref", () => {
  it("遷移元があれば符号化して付け、無ければ付けない", () => {
    expect(signInHref(null)).toBe("/signin");
    expect(signInHref("/rounds/r1#settings")).toBe(
      "/signin?returnTo=%2Frounds%2Fr1%23settings",
    );
  });
});

describe("redirectFor", () => {
  it("サインイン済みでサインインを開くと、遷移元か既定の行き先へ送る", () => {
    expect(
      redirectFor({
        signedIn: true,
        pathname: "/signin",
        search: "?returnTo=%2Fteams",
      }),
    ).toBe("/teams");
    expect(
      redirectFor({ signedIn: true, pathname: "/signin", search: "" }),
    ).toBe("/rounds");
  });

  it("それ以外は送らない", () => {
    expect(
      redirectFor({ signedIn: false, pathname: "/signin", search: "" }),
    ).toBeNull();
    expect(
      redirectFor({ signedIn: true, pathname: "/rounds", search: "" }),
    ).toBeNull();
  });
});
