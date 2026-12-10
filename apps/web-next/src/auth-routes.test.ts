import { describe, expect, it } from "vitest";
import {
  destinationOf,
  isProtectedPath,
  redirectFor,
  signInHref,
} from "./auth-routes";
import { HOME_PATH, ROUNDS_PATH, SCREEN_ROUTES, SIGN_IN_PATH } from "./routes";

// 遷移元の検証、サインインへの案内、転送の表は、旧い実装のテスト(apps/web/src/features/auth/domain/auth-routes.test.ts)と同じ入力である。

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

    it("長さが2048を超える値も、同一オリジンの保護パスなら受け入れる", () => {
      // Given

      // When
      const raw = `/rounds/${"a".repeat(3000)}`;
      const result = destinationOf(raw);

      // Then
      expect(result).toBe(raw);
    });
  });
});

describe("destinationOf: チームの画面の遷移元", () => {
  const Team = "/teams/123e4567-e89b-12d3-a456-426614174000";

  it.each(["/teams", "/teams/new", Team, `${Team}#settings/account`])(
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

// 認証済みでサインインを開いたときだけ、遷移元(検証はdestinationOf)か既定の行き先へ送る。
describe("redirectFor", () => {
  it.each([
    [
      "クエリとハッシュを含む遷移元",
      "/rounds/x?a=1#settings/account",
      "/rounds/x?a=1#settings/account",
    ],
    ["拒否される遷移元", "https://evil.com/rounds", "/rounds"],
  ])(
    "認証済みでサインインを%s付きで開くと、検証した行き先を返す",
    (_name, returnTo, expected) => {
      // Given
      const search = `?returnTo=${encodeURIComponent(returnTo)}`;

      // When
      const result = redirectFor({
        signedIn: true,
        pathname: "/signin",
        search,
      });

      // Then
      expect(result).toBe(expected);
    },
  );

  it("認証済みでサインインを遷移元なしで開くと、ラウンド一覧を返す", () => {
    // Given
    // When
    const result = redirectFor({
      signedIn: true,
      pathname: "/signin",
      search: "",
    });

    // Then
    expect(result).toBe("/rounds");
  });

  it.each([
    ["未認証でサインイン", false, "/signin"],
    ["認証済みでサインインの配下", true, "/signin/extra"],
    ["認証済みでサインイン後の画面", true, "/rounds/1"],
  ])("%sを開くと、リダイレクトしない", (_name, signedIn, pathname) => {
    // Given
    // When
    const result = redirectFor({
      signedIn,
      pathname,
      search: "?returnTo=%2Frounds%2Fx",
    });

    // Then
    expect(result).toBeNull();
  });
});
