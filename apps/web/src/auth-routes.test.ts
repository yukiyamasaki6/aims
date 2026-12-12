import { describe, expect, it } from "vitest";
import {
  type Audience,
  audienceOf,
  destinationOf,
  redirectOf,
  signInHref,
} from "./auth-routes";
import {
  HOME_PATH,
  PRIVACY_PATH,
  ROUNDS_PATH,
  SCREEN_ROUTES,
  SIGN_IN_PATH,
  TERMS_PATH,
} from "./routes";

// 保護の範囲に入らない、公開の画面の行と、見せてよい利用者。新しい根を表に足したときは、保護の範囲(auth-routes.ts)を直すか、ここに名前で挙げる。
const PUBLIC_AUDIENCES: Record<string, Audience> = {
  [HOME_PATH]: "anyone",
  [SIGN_IN_PATH]: "signed-out",
  [TERMS_PATH]: "anyone",
  [`${TERMS_PATH}/:version`]: "anyone",
  [PRIVACY_PATH]: "anyone",
  [`${PRIVACY_PATH}/:version`]: "anyone",
};

// URLの型の`:名前`を、具体的な1区切りに替えた経路。
function samplePathOf(pattern: string): string {
  return pattern.replace(/:\w+/g, "sample-id");
}

describe("経路の表と保護の範囲の照合", () => {
  it.each(SCREEN_ROUTES.map((route) => [route.pattern]))(
    "%sは、保護の範囲に入りサインイン済みにだけ見せてサインインの後の戻り先として許されるか、公開の画面として見せてよい利用者を挙げてある",
    (pattern) => {
      const path = samplePathOf(pattern);
      const publicAudience = PUBLIC_AUDIENCES[pattern];
      expect(destinationOf(path) === path).toBe(publicAudience === undefined);
      expect(audienceOf(path)).toBe(publicAudience ?? "signed-in");
    },
  );

  it("公開の画面として挙げた行は、全て表にある", () => {
    const patterns: string[] = SCREEN_ROUTES.map((route) => route.pattern);
    expect(
      Object.keys(PUBLIC_AUDIENCES).filter((p) => !patterns.includes(p)),
    ).toEqual([]);
  });
});

describe("audienceOf: 表に無い経路", () => {
  it.each([
    ["保護の範囲の配下", "/rounds/a/b", "signed-in"],
    ["保護の範囲の外", "/unknown-page", "anyone"],
    ["サインインの下の経路", "/signin/x", "anyone"],
  ] as const)("%s(%s)は、%sに見せる", (_name, pathname, expected) => {
    // Given

    // When
    const result = audienceOf(pathname);

    // Then
    expect(result).toBe(expected);
  });
});

describe("redirectOf: 描く前の判定", () => {
  const at = (pathname: string, search = "", hash = "") => ({
    pathname,
    search,
    hash,
  });

  describe("見せてよいとき", () => {
    it.each([
      ["サインイン済みで紹介の画面", at(HOME_PATH), true],
      ["未サインインで紹介の画面", at(HOME_PATH), false],
      ["サインイン済みでサインイン後の画面", at("/teams/x", "?a=1"), true],
      [
        "未サインインでサインインの画面",
        at(SIGN_IN_PATH, "?returnTo=%2Frounds"),
        false,
      ],
    ])("%sは、移らない", (_name, location, signedIn) => {
      // Given

      // When
      const result = redirectOf(location, signedIn);

      // Then
      expect(result).toBeNull();
    });
  });

  it("未サインインでサインイン後の画面を開くと、パス、クエリ、ハッシュを遷移元に付けたサインインへ移る", () => {
    // Given

    // When
    const result = redirectOf(
      at("/rounds/history", "?return=1", "#settings/account"),
      false,
    );

    // Then
    expect(result).toBe(
      signInHref("/rounds/history?return=1#settings/account"),
    );
  });

  describe("サインイン済みでサインインの画面を開くと", () => {
    it.each([
      [
        "許される遷移元があれば、そこへ移る",
        "?returnTo=%2Frounds%2Fnew%23settings",
        "/rounds/new#settings",
      ],
      ["遷移元が無ければ、既定の行き先へ移る", "", ROUNDS_PATH],
      [
        "遷移元が外部のURLなら、既定の行き先へ移る",
        "?returnTo=https%3A%2F%2Fevil.com%2Frounds",
        ROUNDS_PATH,
      ],
      [
        "遷移元がサインインの画面なら、既定の行き先へ移る",
        "?returnTo=%2Fsignin",
        ROUNDS_PATH,
      ],
    ])("%s", (_name, search, expected) => {
      // Given

      // When
      const result = redirectOf(at(SIGN_IN_PATH, search), true);

      // Then
      expect(result).toBe(expected);
    });
  });
});

describe("destinationOf: 遷移元の検証", () => {
  describe("保護範囲(/rounds)の相対パスの場合", () => {
    it.each([
      ["/rounds", "/rounds"],
      ["/rounds/", "/rounds/"],
      ["/rounds/new", "/rounds/new"],
      [
        "/rounds/00000000-0000-0000-0000-000000000000?a=1",
        "/rounds/00000000-0000-0000-0000-000000000000?a=1",
      ],
      ["/rounds/new?x=1&y=%E3%81%82", "/rounds/new?x=1&y=%E3%81%82"],
      ["/rounds#settings/account/email", "/rounds#settings/account/email"],
      [
        "/rounds/history?return=1#settings/account",
        "/rounds/history?return=1#settings/account",
      ],
      ["/rounds/new#section", "/rounds/new#section"],
    ])("%sを検証して%sを返す", (raw, expected) => {
      // Given

      // When
      const result = destinationOf(raw);

      // Then
      expect(result).toBe(expected);
    });

    it("解析後に/rounds配下へ正規化されるドットセグメントは、正規化後の値を返す", () => {
      // Given

      // When
      const raw = "/rounds/x/../new";
      const result = destinationOf(raw);

      // Then
      expect(result).toBe("/rounds/new");
    });

    it("ドットセグメントは正規化し、ハッシュは保つ", () => {
      // Given

      // When
      const result = destinationOf("/rounds/x/../new#settings/account");

      // Then
      expect(result).toBe("/rounds/new#settings/account");
    });
  });

  describe("拒否する値の場合(型・別オリジン・保護範囲の外)", () => {
    it.each([
      ["null", null],
      ["空文字", ""],
      ["スキームなしの外部ホスト(//)", "//evil.com"],
      ["スキームなしの外部ホスト(//rounds)", "//rounds/new"],
      ["スキーム付きの外部URL", "https://evil.com"],
      ["スキーム付きで/rounds配下に見えるURL", "https://evil.com/rounds/new"],
      ["javascriptスキーム", "javascript:alert(1)"],
      ["dataスキーム", "data:text/html,x"],
      ["/\\で始まる値", "/\\evil.com"],
      ["バックスラッシュで/rounds配下から抜ける値", "/rounds\\..\\signin"],
      ["タブを挟んだ外部ホスト", "/\t/evil.com"],
      ["改行を挟んだ外部ホスト", "/\n/evil.com"],
      ["復帰文字を挟んだ外部ホスト", "/\r/evil.com"],
      ["/signin", "/signin"],
      ["クエリ付きの/signin", "/signin?returnTo=%2Frounds"],
      ["/unknown-page", "/unknown-page"],
      ["ルート", "/"],
      ["/roundsで始まる別のパス", "/roundsx"],
      ["/teamsで始まる別のパス", "/teamsx"],
      ["/rounds配下から/signinへ抜けるドットセグメント", "/rounds/../signin"],
      ["エンコードされたドットセグメント", "/rounds/%2e%2e/signin"],
      ["/roundsを装うクエリ", "/signin?next=/rounds"],
    ])("%sは拒否して既定の行き先を返す", (_name, raw) => {
      // Given

      // When
      const result = destinationOf(raw);

      // Then
      expect(result).toBe(ROUNDS_PATH);
    });
  });

  describe("URLの正規化で保護パスになる値の場合", () => {
    it.each([
      ["パス末尾の改行", "/rounds/new\n", "/rounds/new"],
      ["NUL文字", "/rounds/\u0000new", "/rounds/%00new"],
      ["DEL文字", "/rounds/\u007fnew", "/rounds/%7Fnew"],
      ["バックスラッシュ", "/rounds\\new", "/rounds/new"],
      ["先頭の/が無い値", "rounds/new", "/rounds/new"],
    ])(
      "%sは、同一オリジンの保護パスなので、正規化後の値を返す",
      (_name, raw, expected) => {
        // Given

        // When
        const result = destinationOf(raw);

        // Then
        expect(result).toBe(expected);
      },
    );
  });
});

describe("destinationOf: チームの画面の遷移元", () => {
  const Team = "/teams/123e4567-e89b-12d3-a456-426614174000";

  it.each(["/teams", Team, `${Team}#settings/account`])(
    "%sは遷移元として受け付ける",
    (raw) => {
      // Given

      // When
      const result = destinationOf(raw);

      // Then
      expect(result).toBe(raw);
    },
  );
});

describe("signInHref", () => {
  it("/rounds配下の遷移元を、エンコードしたreturnTo付きの/signinにする", () => {
    // Given

    // When
    const from = "/rounds/new?x=1";
    const result = signInHref(from);

    // Then
    expect(result).toBe(`/signin?returnTo=${encodeURIComponent(from)}`);
    expect(result).toBe("/signin?returnTo=%2Frounds%2Fnew%3Fx%3D1");
  });

  it("ハッシュ付きの遷移元を、ハッシュも符号化してreturnTo付きの/signinにする", () => {
    // Given

    // When
    const result = signInHref("/rounds#settings/account");

    // Then
    expect(result).toBe("/signin?returnTo=%2Frounds%23settings%2Faccount");
  });

  it("遷移元がnullのときは、returnTo無しの/signinにする", () => {
    // Given

    // When
    const result = signInHref(null);

    // Then
    expect(result).toBe("/signin");
  });
});

describe("招待の参加の画面の遷移元", () => {
  it.each(["/rounds/join", "/teams/join"])(
    "サインインしていない端末で%sの招待を開くと、招待を遷移元に残し、サインイン済みになると招待に戻る",
    (pathname) => {
      // Given
      const search = "?invite=0123456789AB";

      // When
      const toSignIn = redirectOf({ pathname, search, hash: "" }, false);
      const signIn = new URL(toSignIn as string, "http://localhost");
      const back = redirectOf(
        { pathname: signIn.pathname, search: signIn.search, hash: "" },
        true,
      );

      // Then
      expect(signIn.pathname).toBe("/signin");
      expect(back).toBe(`${pathname}${search}`);
    },
  );
});
