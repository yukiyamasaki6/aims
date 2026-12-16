import type { Page } from "@playwright/test";
import { INDEXED_PATHS, SITE_URL } from "@/app/site";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { currentLegalVersionOnDiskOf } from "@/legal/legal-test-helpers";
import { HOME_PATH, SCREEN_ROUTES, TERMS_PATH } from "@/routes";
import { expect, test } from "../fixtures";
import { LEGAL_KINDS, LEGAL_PATHS } from "../helpers/legal";

const legalText = translatorFor("legal");

// IDを含む画面の枠のHTMLはIDによらないので、見本の値でよい。
const SAMPLE_ID = "00000000-0000-4000-8000-000000000000";

// JavaScriptを実行しないクローラの読み方で、配信されたHTMLを確かめる。
test.use({
  storageState: { cookies: [], origins: [] },
  javaScriptEnabled: false,
});

// クローラが読めるかを確かめるので、メタデータの要素はheadの中だけから探す。
function headMeta(page: Page, key: "name" | "property", value: string) {
  return page.locator(`head meta[${key}="${value}"]`);
}

async function contentOf(page: Page, key: "name" | "property", value: string) {
  const meta = headMeta(page, key, value);
  await expect(meta, `headの${value}`).toHaveCount(1);
  return (await meta.getAttribute("content")) ?? "";
}

test.describe("画面ごとの掲載の指示とメタデータ", () => {
  for (const { pattern } of SCREEN_ROUTES) {
    const indexed = (INDEXED_PATHS as readonly string[]).includes(pattern);
    const kind = LEGAL_KINDS.find(
      (candidate) =>
        pattern === LEGAL_PATHS[candidate] ||
        pattern.startsWith(`${LEGAL_PATHS[candidate]}/`),
    );

    test(`${pattern}を開くと、${indexed ? "掲載を許可して自身を代表URLに示す" : "掲載しないことを示し、代表URLを示さない"}`, async ({
      page,
    }) => {
      let path: string = pattern.replace(":id", SAMPLE_ID);
      if (kind && path.includes(":version")) {
        const version = await currentLegalVersionOnDiskOf(kind, new Date());
        expect(version).not.toBeNull();
        path = path.replace(":version", version as string);
      }

      const response = await page.goto(path);

      expect(response?.status()).toBe(200);
      const robots = headMeta(page, "name", "robots");
      await expect(robots, "headのrobots").toHaveCount(1);
      const canonical = page.locator('link[rel="canonical"]');
      if (indexed) {
        await expect(robots).not.toHaveAttribute("content", /noindex/);
        await expect(robots).toHaveAttribute("content", /\bindex\b/);
        const headCanonical = page.locator('head link[rel="canonical"]');
        await expect(headCanonical, "headのcanonical").toHaveCount(1);
        const href = (await headCanonical.getAttribute("href")) ?? "";
        expect(new URL(href).href).toBe(new URL(pattern, SITE_URL).href);
      } else {
        await expect(robots).toHaveAttribute("content", /noindex/);
        await expect(canonical, "canonical").toHaveCount(0);
      }

      // 紹介画面の題名は、内容を確かめるテストで確かめる。
      if (pattern !== HOME_PATH) {
        // toHaveTextはheadの中の文字を読まないので、textContentを比べる。
        await expect(page.locator("head title")).toHaveJSProperty(
          "textContent",
          kind ? `${legalText(kind)} | AIMS` : "AIMS",
        );
      }
      if (kind && pattern === LEGAL_PATHS[kind]) {
        const description = await contentOf(page, "name", "description");
        expect(description).toContain(legalText(kind));
        expect(description).toContain("AIMS");
      }
    });
  }
});

// 紹介画面の題名と説明。
async function homeTitleAndDescription(page: Page) {
  const title = (await page.locator("head title").textContent()) ?? "";
  const description = await contentOf(page, "name", "description");
  return { title, description };
}

test.describe("紹介画面の検索と共有向けの情報", () => {
  test("紹介画面を開くと、アーチェリーの点数記録アプリAIMSであることが、本文、題名、説明から読める", async ({
    page,
  }) => {
    await page.goto(HOME_PATH);

    const heading = page.locator("h1");
    await expect(heading, "見出し").toContainText("アーチェリー");
    await expect(heading, "見出し").toContainText("点数記録");
    await expect(
      page.getByRole("banner").locator("img"),
      "ロゴの代替テキスト",
    ).toHaveAttribute("alt", "AIMS");
    const { title, description } = await homeTitleAndDescription(page);
    for (const word of ["AIMS", "アーチェリー", "点数記録アプリ"]) {
      expect(title, "題名").toContain(word);
    }
    for (const word of ["AIMS", "アーチェリー", "点数を記録", "Webアプリ"]) {
      expect(description, "説明").toContain(word);
    }
  });

  test("紹介画面を開くと、構造化データが、サイトの名前・URL・説明・言語を示す", async ({
    page,
  }) => {
    await page.goto(HOME_PATH);

    const { description } = await homeTitleAndDescription(page);
    const structuredData = page.locator('script[type="application/ld+json"]');
    await expect(structuredData, "構造化データ").toHaveCount(1);
    expect(
      JSON.parse((await structuredData.textContent()) ?? ""),
      "構造化データ",
    ).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "AIMS",
      alternateName: "Archery Integrated Management System",
      url: "https://aims-archery.com/",
      description,
      inLanguage: "ja",
    });
  });

  test("紹介画面を開くと、共有の情報が題名と説明と本番の絶対URLの画像を示し、画像を取得できる", async ({
    page,
    request,
  }) => {
    await page.goto(HOME_PATH);

    const { title, description } = await homeTitleAndDescription(page);
    expect(await contentOf(page, "property", "og:title")).toBe(title);
    expect(await contentOf(page, "property", "og:description")).toBe(
      description,
    );
    expect(await contentOf(page, "property", "og:image:width")).toBe("1200");
    expect(await contentOf(page, "property", "og:image:height")).toBe("630");
    await expect(
      headMeta(page, "name", "twitter:image"),
      "headのtwitter:image",
    ).toHaveCount(1);
    // 共有の画像は本番の絶対URLで示すので、同じパスをテストのサーバーから取得する。
    const image = new URL(await contentOf(page, "property", "og:image"));
    expect(image.origin).toBe("https://aims-archery.com");
    const imageResponse = await request.get(`${image.pathname}${image.search}`);
    expect(imageResponse.status()).toBe(200);
    expect(imageResponse.headers()["content-type"]).toBe("image/png");
  });

  test("利用規約を開くと、共有の情報に、共有の画像と利用規約の題名がある", async ({
    page,
  }) => {
    await page.goto(TERMS_PATH);

    await expect(
      headMeta(page, "property", "og:image"),
      "headのog:image",
    ).toHaveCount(1);
    const title = (await page.locator("head title").textContent()) ?? "";
    expect(await contentOf(page, "property", "og:title")).toBe(title);
  });
});

test.describe("クローラによる発見", () => {
  test("robots.txtを取得し、示されたサイトマップをたどると、掲載する画面の一覧が得られる", async ({
    request,
  }) => {
    // robots.txtを取得して、サイトマップの場所を読む。
    const robots = await request.get("/robots.txt");
    expect(robots.status()).toBe(200);
    expect(robots.headers()["content-type"]).toContain("text/plain");
    const sitemapLine = /^Sitemap:\s*(\S+)\s*$/im.exec(await robots.text());
    expect(sitemapLine, "Sitemapの行").not.toBeNull();

    // 示されたサイトマップを取得して、掲載する画面の一覧を読む。
    const sitemapUrl = new URL(sitemapLine?.[1] ?? "");
    expect(sitemapUrl.origin).toBe("https://aims-archery.com");
    const sitemap = await request.get(sitemapUrl.pathname);
    expect(sitemap.status()).toBe(200);
    const locations = [
      ...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g),
    ].map(([, location]) => new URL(location).href);
    expect(locations.sort()).toEqual(
      INDEXED_PATHS.map((path) => new URL(path, SITE_URL).href).sort(),
    );
  });
});
