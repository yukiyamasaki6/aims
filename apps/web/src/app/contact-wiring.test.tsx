import "fake-indexeddb/auto";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactSettings } from "@/contact";
import { bugBodyOf, decodeMailto } from "@/contact/contact-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { RootClientEntry } from "./root-client-entry";

// 結線のテスト。入口とフッターは実物を通し、メール作成画面を開く境界だけを、渡されたURLを記録する偽物にする。
const opened = vi.hoisted((): string[] => []);
vi.mock("@/contact", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/contact")>();
  return {
    ...actual,
    createBrowserContact: (readAccountId: () => string | null) => ({
      ...actual.createBrowserContact(readAccountId),
      openMail: (url: string) => {
        opened.push(url);
      },
    }),
  };
});

// SDKの接続は、認証サービスへ通信しない偽物にする。
vi.mock("@supabase/supabase-js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
  }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const contactText = translatorFor("contact");

const USER_ID = "7f1c2a4e-3b5d-4e6f-8a9b-0c1d2e3f4a5b";

// jsdomにmatchMediaが無いため、入口の表示領域の補償が読む名前を、補償しない偽物で差す。
let viewport: FakeViewport;

beforeEach(() => {
  viewport = installFakeViewport();
  // 公開画面(誰にでも見せる画面)で描く。
  window.history.replaceState(null, "", "/terms");
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("UA-x");
  vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "abc1234");
});

afterEach(() => {
  viewport.restore();
  opened.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

async function pressBugReport() {
  const user = userEvent.setup();
  render(
    <RootClientEntry>
      <ContactSettings />
    </RootClientEntry>,
  );
  await user.click(
    await screen.findByRole("button", { name: contactText("bugAction") }),
  );
}

describe("ContactSettings", () => {
  it("端末の保存にUUID形式のIDがあるとき、不具合報告の本文のアカウントIDにそのIDが入る", async () => {
    // Given
    window.localStorage.setItem("aims:local-user-id", USER_ID);

    // When
    await pressBugReport();

    // Then
    expect(opened).toHaveLength(1);
    expect(decodeMailto(opened[0]).body).toBe(
      bugBodyOf({ version: "abc1234", userAgent: "UA-x", accountId: USER_ID }),
    );
  });

  it("端末の識別情報が無いとき、不具合報告の本文のアカウントIDの行が「アカウントID: なし」になる", async () => {
    // Given
    // When
    await pressBugReport();

    // Then
    expect(opened).toHaveLength(1);
    expect(decodeMailto(opened[0]).body).toBe(
      bugBodyOf({ version: "abc1234", userAgent: "UA-x", accountId: "なし" }),
    );
  });
});
