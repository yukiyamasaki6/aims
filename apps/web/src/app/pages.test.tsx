import { render } from "@testing-library/react";
import type { ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { SCREEN_ROUTES } from "@/routes";

// 能力の画面は、それぞれの単位のテストで確かめるため、どの画面かだけを示すmain要素に差し替える(ページのファイルが、どの画面を返すかを確かめる)。
vi.mock("@/teams", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TeamsScreen: () => <main data-screen="TeamsScreen" />,
  TeamAddScreen: () => <main data-screen="TeamAddScreen" />,
  TeamScreen: () => <main data-screen="TeamScreen" />,
}));
vi.mock("@/account", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SignInScreen: () => <main data-screen="SignInScreen" />,
}));
vi.mock("@/rounds", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  RoundsHomeScreen: () => <main data-screen="RoundsHomeScreen" />,
  RoundStartScreen: () => <main data-screen="RoundStartScreen" />,
  RoundDetailScreen: () => <main data-screen="RoundDetailScreen" />,
}));
vi.mock("@/history", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  HistoryScreen: () => <main data-screen="HistoryScreen" />,
}));
vi.mock("@/introduction", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  IntroScreen: () => <main data-screen="IntroScreen" />,
}));

// Vitest(Vite)が変換するimport.meta.globの、このテストが使う形だけを宣言する(vite/clientの型は、このパッケージから解決できない)。
declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true }): Record<string, T>;
  }
}

// app/の下の全てのページのファイル。経路は、ファイルの置き場から、経路の群(`(名前)`)を除き、`[名前]`を`:名前`に替えて求める。
type PageModule = {
  default: ComponentType;
  dynamicParams?: boolean;
  generateStaticParams?: () => Record<string, string>[];
};

const pageModules = import.meta.glob<PageModule>("./**/page.tsx", {
  eager: true,
});

function patternOf(file: string): string {
  const segments = file
    .replace(/^\.\//, "")
    .replace(/\/?page\.tsx$/, "")
    .split("/")
    .filter((segment) => segment !== "" && !/^\(.+\)$/.test(segment))
    .map((segment) => segment.replace(/^\[(.+)\]$/, ":$1"));
  return `/${segments.join("/")}`;
}

const pages = new Map(
  Object.entries(pageModules).map(([file, module]) => [
    patternOf(file),
    module,
  ]),
);

describe("経路の表とapp/のページのファイルの照合", () => {
  it("表の行とページのファイルが、過不足なく対応する", () => {
    expect([...pages.keys()].sort()).toEqual(
      SCREEN_ROUTES.map((route) => route.pattern).sort(),
    );
  });

  it.each(SCREEN_ROUTES.map((route) => [route.pattern]))(
    "%sのページが描ける",
    (pattern) => {
      const Page = (pages.get(pattern) as PageModule).default;
      expect(() =>
        render(<Page />, { wrapper: IntlTestProvider }),
      ).not.toThrow();
    },
  );
});

describe("ページのファイルが返す画面", () => {
  it.each([
    ["/", "IntroScreen"],
    ["/signin", "SignInScreen"],
  ])("%sのページは、%sを返す", (pattern, name) => {
    // Given
    const Page = (pages.get(pattern) as PageModule).default;

    // When
    const { container } = render(<Page />, { wrapper: IntlTestProvider });

    // Then
    expect(
      container.querySelector(`main[data-screen="${name}"]`),
    ).not.toBeNull();
  });
});

describe("サインインの後の画面のページ", () => {
  // サインインの後の画面は、(main)のレイアウトが経路から選ぶ(layout.tsxのSCREENSが正本。layout.test.tsxが確かめる)。ページは何も描かない。
  const framed = Object.entries(pageModules)
    .filter(([file]) => file.startsWith("./(main)/"))
    .map(([file]) => [patternOf(file)]);

  it.each(framed)("%sのページは何も描かない", (pattern) => {
    // Given
    const Page = (pages.get(pattern) as PageModule).default;

    // When
    const { container } = render(<Page />, { wrapper: IntlTestProvider });

    // Then
    expect(container).toBeEmptyDOMElement();
  });

  it("サインインの後の画面の経路は、全て(main)の下にある", () => {
    expect(framed.map(([pattern]) => pattern).sort()).toEqual(
      SCREEN_ROUTES.map((route) => route.pattern)
        .filter((pattern) => pattern !== "/" && pattern !== "/signin")
        .sort(),
    );
  });
});

describe("IDを含む画面のページ", () => {
  // 枠のHTML(serwist.config.mjsが読む)は、プリレンダーする引数だけから作られる。
  it.each(
    SCREEN_ROUTES.filter((route) => route.pattern.includes(":")).map(
      (route) => [route.pattern, route.frame],
    ),
  )(
    "%sは、枠%sだけをプリレンダーし、ほかのIDを動的に描かない",
    (pattern, frame) => {
      const page = pages.get(pattern) as PageModule;
      const rendered = (page.generateStaticParams?.() ?? []).map((params) =>
        pattern.replace(/:(\w+)/g, (_, name: string) => params[name]),
      );
      expect(rendered).toEqual([frame]);
      expect(page.dynamicParams).toBe(false);
    },
  );
});
