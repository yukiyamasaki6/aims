import type { ReactNode } from "react";
import { prerender } from "react-dom/static";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import {
  effectiveDateLineOf,
  legalVersionsOnDiskOf,
} from "@/legal/legal-test-helpers";

// Vitest(Vite)が変換するimport.meta.globの、このテストが使う形だけを宣言する(pages.test.tsxと同じ)。
declare global {
  interface ImportMeta {
    glob<T>(pattern: string, options: { eager: true }): Record<string, T>;
  }
}

// 現行版と各版のページのファイル。下のディレクトリのファイルは公開面を通さないimportとして禁じられるため、globで読む。
const currentPages = import.meta.glob<{ default: () => ReactNode }>(
  "./*/page.tsx",
  { eager: true },
);
const versionPages = import.meta.glob<{
  default: (props: {
    params: Promise<{ version: string }>;
  }) => Promise<ReactNode>;
}>("./*/*/page.tsx", { eager: true });

// 要求の外では、Next.jsのconnection()は使えないため、何もしない約束に差し替える。
vi.mock("next/server", () => ({ connection: async () => {} }));

// Next.jsのnotFound()が投げる例外の印。
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";

// 非同期のサーバー部品であるページを、実際の文書のファイルを読ませてHTMLへ描く。文言は提供元から渡す。
async function renderToHtml(node: ReactNode): Promise<string> {
  const { prelude } = await prerender(
    <IntlTestProvider>{node}</IntlTestProvider>,
  );
  return new Response(prelude).text();
}

afterEach(() => {
  vi.useRealTimers();
});

describe.each(["terms", "privacy"] as const)("%sのページ", (kind) => {
  const CurrentPage = currentPages[`./${kind}/page.tsx`].default;
  const VersionPage = versionPages[`./${kind}/[version]/page.tsx`].default;

  it("現行版のページは、最も古い版の施行日の0時(日本時間)ちょうどに開くと、その版の本文を描く", async () => {
    // Given
    const oldest = (await legalVersionsOnDiskOf(kind)).at(-1) as string;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${oldest}T00:00:00+09:00`));

    // When
    const html = await renderToHtml(<CurrentPage />);

    // Then
    expect(html).toContain(effectiveDateLineOf(oldest));
  });

  it("現行版のページは、施行日が到来した版が無いとき、見つからない扱いにする", async () => {
    // Given
    const oldest = (await legalVersionsOnDiskOf(kind)).at(-1) as string;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${oldest}T00:00:00+09:00`).getTime() - 1);

    // When
    const rendering = renderToHtml(<CurrentPage />);

    // Then
    await expect(rendering).rejects.toMatchObject({
      digest: NOT_FOUND_DIGEST,
    });
  });

  it("各版のページは、URLの版の本文を描く", async () => {
    // Given
    const versions = await legalVersionsOnDiskOf(kind);

    // When
    const shown: string[] = [];
    for (const version of versions) {
      const html = await renderToHtml(
        <VersionPage params={Promise.resolve({ version })} />,
      );
      if (html.includes(effectiveDateLineOf(version))) shown.push(version);
    }

    // Then
    expect(shown).toEqual(versions);
  });

  it("一覧に無い版のページは、見つからない扱いにする", async () => {
    // Given
    // When
    const rendering = renderToHtml(
      <VersionPage params={Promise.resolve({ version: "2000-01-01" })} />,
    );

    // Then
    await expect(rendering).rejects.toMatchObject({
      digest: NOT_FOUND_DIGEST,
    });
  });
});
