import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { DbResponse } from "@/server";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  createFakeConnectivity,
  createFakeUniqueIds,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import {
  createRounds,
  RoundStartScreen,
  type RoundsDeps,
  RoundsHomeScreen,
  RoundsProvider,
} from ".";
import { resetIndexedDb } from "./ledger/record-storage-test-helpers";
import { USER } from "./ledger/round-records-test-helpers";

const t = translatorFor("rounds");

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };

// 入口が渡す依存の形。土台は偽物で、データベースの問い合わせは失敗する。開始の時刻は日本の2026-12-10の0時30分。
function depsOf() {
  const connectivity = createFakeConnectivity();
  const clock = createManualClock(Date.UTC(2026, 11, 9, 15, 30), 540);
  const navigation = createFakePageNavigation();
  const deps: RoundsDeps = {
    storage: createStorage(),
    identity: { read: () => USER },
    content: createContentFetcher({
      sessionReader: createFakeSignedInReader().sessionReader,
      connectivity,
      clock,
    }),
    database: {
      select: vi.fn(async () => FAILED),
      selectRpc: vi.fn(async () => FAILED),
      update: vi.fn(async () => FAILED),
      delete: vi.fn(async () => FAILED),
      rpc: vi.fn(async () => FAILED),
    } as unknown as RoundsDeps["database"],
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity,
    visibility: createFakeVisibility(),
    clock,
    ids: createFakeUniqueIds().ids,
    pageNavigation: navigation.pageNavigation,
  };
  return { deps, navigation };
}

beforeEach(async () => {
  await resetIndexedDb();
  localStorage.clear();
});

// 入口の結線と同じく、生成物を文脈で渡し、その内側に公開面の画面を描く。
async function renderInRounds(screenNode: ReactNode) {
  const { deps, navigation } = depsOf();
  const rounds = createRounds(deps);
  rounds.start(USER);
  const user = userEvent.setup();
  render(
    <IntlTestProvider>
      <AppLinkTestProvider>
        <RoundsProvider rounds={rounds}>{screenNode}</RoundsProvider>
      </AppLinkTestProvider>
    </IntlTestProvider>,
  );
  return { navigation, user };
}

describe("ラウンドの公開面の画面(ホーム、開始)", () => {
  it("ホームは、文脈の内側で、見出しと、入力中が無いことと、水和の目印を描く", async () => {
    // Given
    // When
    await renderInRounds(<RoundsHomeScreen />);

    // Then
    expect(
      screen.getByRole("heading", { level: 1, name: t("homeTitle") }),
    ).toBeInTheDocument();
    expect(await screen.findByText(t("homeEmpty"))).toBeInTheDocument();
    expect(screen.getByTestId("new-round-fab")).toHaveAttribute(
      "data-hydrated",
      "true",
    );
  });

  it("開始は、生成物の時計の日付でラウンドを始めて詳細へ移り、同じ文脈のホームに入力中として出る", async () => {
    // Given
    const { navigation, user } = await renderInRounds(
      <>
        <RoundStartScreen />
        <RoundsHomeScreen />
      </>,
    );

    // When
    await user.click(screen.getByTestId("round-start-button"));

    // Then
    expect(navigation.go).toHaveBeenCalledOnce();
    const [path] = navigation.go.mock.calls[0];
    const card = await screen.findByRole("link", {
      name: /\d{4}\/\d{2}\/\d{2}/,
    });
    expect(card).toHaveAttribute("href", path);
  });
});
