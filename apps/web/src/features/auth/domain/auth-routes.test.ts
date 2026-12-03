import { describe, expect, it } from "vitest";
import { ROUNDS_HOME_PATH } from "@/routes";
import {
  destinationOf,
  redirectFor,
  returnToWithHash,
  signInHref,
} from "./auth-routes";

// 保護の範囲の根は使う側が渡す引数のため、既存の件は一覧の経路で確かめる。
const _ROUNDS = "/rounds";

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
      ["/signup", "/signup"],
      ["/unknown-page", "/unknown-page"],
      ["ルート", "/"],
      ["/roundsで始まる別のパス", "/roundsx"],
      ["/rounds配下から/signinへ抜けるドットセグメント", "/rounds/../signin"],
      ["エンコードされたドットセグメント", "/rounds/%2e%2e/signin"],
      ["/roundsを装うクエリ", "/signin?next=/rounds"],
      ["/settingsで始まる別のパス", "/settingsx"],
      ["旧設定の画面(保護の範囲の外)", "/settings"],
      ["旧設定の配下の画面", "/settings/x"],
      ["旧設定にハッシュを付けた値", "/settings#settings/account"],
      ["/rounds配下から旧設定へ抜けるドットセグメント", "/rounds/../settings"],
      ["/settingの綴り違い", "/setting"],
      ["スキームなしの外部ホスト(//settings)", "//evil.example/settings"],
      ["スキーム付きで/settingsに見えるURL", "https://evil.example/settings"],
      [
        "/settings配下から/signinへ抜けるドットセグメント",
        "/settings/../signin",
      ],
    ])("%sは拒否して既定の行き先を返す", (_name, raw) => {
      // Given

      // When
      const result = destinationOf(raw);

      // Then
      expect(result).toBe(ROUNDS_HOME_PATH);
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

describe("チームの画面の遷移元と保護", () => {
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

  it.each([
    ["/teams", "/signin?returnTo=%2Fteams"],
    ["/teams/new", "/signin?returnTo=%2Fteams%2Fnew"],
    [Team, `/signin?returnTo=${encodeURIComponent(Team)}`],
  ])(
    "未認証で%sを開くと、それを遷移元に付けたサインインへ移す",
    (pathname, expected) => {
      // Given

      // When
      const result = redirectFor({ signedIn: false, pathname, search: "" });

      // Then
      expect(result).toBe(expected);
    },
  );

  it.each([
    ["未認証で/teamsで始まる別のパス", false, "/teamsx"],
    ["認証済みでチームの画面", true, Team],
  ])("%sを開くと、リダイレクトしない", (_name, signedIn, pathname) => {
    // Given

    // When
    const result = redirectFor({ signedIn, pathname, search: "" });

    // Then
    expect(result).toBeNull();
  });

  it("/teamsで始まる別のパスは遷移元にしない", () => {
    // Given

    // When
    const result = destinationOf("/teamsx");

    // Then
    expect(result).toBe(ROUNDS_HOME_PATH);
  });
});

describe("destinationOf", () => {
  it("許可された遷移元を返す", () => {
    // Given

    // When
    const result = destinationOf("/rounds/new?a=1");

    // Then
    expect(result).toBe("/rounds/new?a=1");
  });

  it("ハッシュ付きの遷移元を、そのまま返す", () => {
    // Given

    // When
    const result = destinationOf("/rounds/history#settings/account/password");

    // Then
    expect(result).toBe("/rounds/history#settings/account/password");
  });

  it("遷移元が無いか許可されない場合は一覧を返す", () => {
    // Given

    // When
    const missing = destinationOf(null);
    const external = destinationOf("https://evil.com/rounds");

    // Then
    expect(missing).toBe("/rounds");
    expect(external).toBe("/rounds");
  });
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

  it("遷移元は、そのままエンコードしてreturnToに付ける", () => {
    // Given

    // When
    const result = signInHref("/rounds/x?a=1&b=2");

    // Then
    expect(result).toBe("/signin?returnTo=%2Frounds%2Fx%3Fa%3D1%26b%3D2");
  });
});

// 経路の規則は、proxyが、セッションの更新の結果の利用者から呼ぶため、ここで要求ごとの行き先を確かめる。
describe("redirectFor", () => {
  const request = {
    signedIn: false,
    pathname: "/",
    search: "",
  };

  it.each([
    [
      "未認証で/roundsを開くと、/roundsを遷移元に付けたサインイン",
      { pathname: "/rounds" },
      "/signin?returnTo=%2Frounds",
    ],
    [
      "未認証で/rounds配下を開くと、クエリ付きの遷移元つきのサインイン",
      { pathname: "/rounds/x", search: "?a=1" },
      "/signin?returnTo=%2Frounds%2Fx%3Fa%3D1",
    ],
    [
      "認証済みでサインインをハッシュ付きの遷移元で開くと、ハッシュを含む遷移元",
      {
        signedIn: true,
        pathname: "/signin",
        search: `?returnTo=${encodeURIComponent("/rounds/history#settings/account")}`,
      },
      "/rounds/history#settings/account",
    ],
    [
      "認証済みでサインインを開くと、ラウンド一覧",
      { signedIn: true, pathname: "/signin" },
      "/rounds",
    ],
    [
      "認証済みでサインインを遷移元付きで開くと、その遷移元",
      {
        signedIn: true,
        pathname: "/signin",
        search: "?returnTo=%2Frounds%2Fx",
      },
      "/rounds/x",
    ],
    [
      "認証済みでサインインをクエリ付きの遷移元で開くと、クエリ付きのその遷移元",
      {
        signedIn: true,
        pathname: "/signin",
        search: `?returnTo=${encodeURIComponent("/rounds/x?a=1")}`,
      },
      "/rounds/x?a=1",
    ],
    [
      "認証済みで廃止されたサインアップを開いても、リダイレクトしない",
      {
        signedIn: true,
        pathname: "/signup",
        search: "?returnTo=%2Frounds%2Fx",
      },
      null,
    ],
    [
      "未認証で廃止されたサインアップを開いても、リダイレクトしない",
      { pathname: "/signup", search: "?returnTo=%2Frounds%2Fx" },
      null,
    ],
  ])("%s", (_name, override, expected) => {
    // Given

    // When
    const result = redirectFor({ ...request, ...override });

    // Then
    expect(result).toBe(expected);
  });

  it.each([
    ["外部のURL", "https://evil.com/rounds"],
    ["スキームを省いた外部のURL", "//evil.com/rounds"],
    ["保護の範囲の外", "/other"],
    ["サインイン", "/signin"],
    ["バックスラッシュで始まる外部のURL", "/\\evil.com/rounds"],
    ["タブを挟んだ外部のURL", "/\t/evil.com/rounds"],
    ["ドットの区間を挟んだ外部のURL", "/.//evil.com/rounds"],
    ["javascriptスキーム", "javascript:alert(1)"],
    ["先頭のスラッシュが無い相対パス", "rounds"],
    ["親の区間で保護の範囲の外へ出る値", "/rounds/../signin"],
  ])(
    "認証済みでサインインを開き、遷移元が拒否される値(%s)なら、ラウンド一覧",
    (_name, returnTo) => {
      // Given
      const search = `?returnTo=${encodeURIComponent(returnTo)}`;

      // When
      const result = redirectFor({
        ...request,
        signedIn: true,
        pathname: "/signin",
        search,
      });

      // Then
      expect(result).toBe("/rounds");
    },
  );

  it.each([
    ["未認証でサインインを開く", { pathname: "/signin" }],
    ["未認証でトップを開く", { pathname: "/" }],
    ["未認証で/roundsで始まる別のパスを開く", { pathname: "/roundsx" }],
    ["未認証で/settingsで始まる別のパスを開く", { pathname: "/settingsx" }],
    ["未認証で/settingsを開く", { pathname: "/settings" }],
    ["未認証で/settings配下を開く", { pathname: "/settings/x" }],
    ["認証済みで/settingsを開く", { signedIn: true, pathname: "/settings" }],
    ["認証済みで/rounds配下を開く", { signedIn: true, pathname: "/rounds/1" }],
    ["認証済みでトップを開く", { signedIn: true, pathname: "/" }],
  ])("%sと、リダイレクトしない", (_name, override) => {
    // Given

    // When
    const result = redirectFor({ ...request, ...override });

    // Then
    expect(result).toBeNull();
  });
});

// 保護の範囲の根は引数で渡る。実在する経路でない値で、規則が根に従うことを確かめる(値そのものが検証の対象)。

describe("returnToWithHash", () => {
  it.each([
    [
      "遷移元がハッシュを持たず、今のハッシュがあれば足す",
      "/rounds/history?return=1",
      "#settings/account/email",
      "/rounds/history?return=1#settings/account/email",
    ],
    [
      "遷移元が既にハッシュを持てば、今のハッシュで上書きしない",
      "/rounds#settings/account",
      "#settings/account/password",
      "/rounds#settings/account",
    ],
    ["今のハッシュが空なら、遷移元を変えない", "/rounds", "", "/rounds"],
    [
      "遷移元が無ければ、今のハッシュがあっても足さず、無いままにする",
      null,
      "#settings/account",
      null,
    ],
  ])("%s", (_name, returnTo, hash, expected) => {
    // Given

    // When
    const result = returnToWithHash(returnTo, hash);

    // Then
    expect(result).toBe(expected);
  });
});
