// 詳細の画面を、入口(段7の結線)と同じく、生成物の文脈(`RoundsProvider`)の内側に公開面から描く。
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_PATH } from "@/routes";
import type { DbResponse } from "@/server";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import {
  createFakeConnectivity,
  createFakeVisibility,
  createManualClock,
} from "@/signals/signals-test-helpers";
import { createStorage } from "@/storage";
import {
  createRounds,
  RoundDetailScreen,
  RoundStartScreen,
  type RoundsDeps,
  RoundsProvider,
} from ".";
import { resetIndexedDb } from "./ledger/record-storage-test-helpers";
import { flush, USER } from "./ledger/round-records-test-helpers";
import { TARGET_FACE_SELECT } from "./reference/reference-columns";
import { seedTargetFaces } from "./rules/target-face-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const t = translatorFor("rounds");
const shared = translatorFor("shared");

const FAILED: DbResponse = { data: null, error: { message: "x" }, status: 500 };

// 入口が渡す依存の形。土台は偽物で、データベースの問い合わせは失敗する。IDはUUIDの形にする(詳細の経路はUUIDだけを読む)。
function depsOf(offline = false) {
  const connectivity = createFakeConnectivity(offline);
  const clock = createManualClock(Date.UTC(2026, 11, 9, 15, 30), 540);
  const navigation = createFakePageNavigation();
  let count = 0;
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
    ids: {
      next: () => {
        count += 1;
        return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
      },
    },
    teams: { fetchPeople: vi.fn() },
    pageNavigation: navigation.pageNavigation,
  };
  return { deps, navigation, connectivity };
}

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  localStorage.clear();
  // 端末に写した的の一覧(配布済みの端末の写しと同じ名前と形)。
  localStorage.setItem(
    `aims:reference:target-faces:${USER}`,
    JSON.stringify({ shape: TARGET_FACE_SELECT, data: seedTargetFaces() }),
  );
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

async function renderDetail(path: string, offline = false) {
  const { deps, navigation, connectivity } = depsOf(offline);
  const rounds = createRounds(deps);
  rounds.start(USER);
  await flush();
  window.history.replaceState(null, "", path);
  const tree = (node: React.ReactNode) => (
    <IntlTestProvider>
      <RoundsProvider rounds={rounds}>{node}</RoundsProvider>
    </IntlTestProvider>
  );
  const rendered = render(tree(<RoundStartScreen />));
  return {
    connectivity,
    navigation,
    rendered,
    tree,
    user: userEvent.setup(),
  };
}

describe("ラウンドの公開面の画面(詳細)", () => {
  it("開始した端末のラウンドを、文脈の内側で、通信を待たずに描き、水和の目印を付ける", async () => {
    // Given: 開始の画面で始め、詳細の経路へ移る。
    const { navigation, rendered, tree, user } = await renderDetail(
      `${ROUNDS_PATH}/new`,
    );
    await user.click(screen.getByTestId("round-start-button"));
    const [path] = navigation.go.mock.calls[0];

    // When
    window.history.replaceState(null, "", path);
    rendered.rerender(tree(<RoundDetailScreen />));

    // Then
    expect(
      await screen.findByTestId("round-config-summary"),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-hydrated="true"]')).not.toBeNull();
  });

  it("端末に無いラウンドの取得が失敗すると、失敗と再試行を出す", async () => {
    // Given / When
    const { rendered, tree } = await renderDetail(
      `${ROUNDS_PATH}/11111111-1111-4111-8111-111111111111`,
    );
    rendered.rerender(tree(<RoundDetailScreen />));

    // Then
    await waitFor(() =>
      expect(screen.getByText(shared("fetchFailed"))).toBeInTheDocument(),
    );
    expect(screen.queryByText(t("detailNotFound"))).not.toBeInTheDocument();
  });

  it("オフラインで端末に無いラウンドを開くと、通信の復帰を待って取り直す", async () => {
    // Given: オフラインで、端末に無いラウンドを開く。
    const { connectivity, rendered, tree } = await renderDetail(
      `${ROUNDS_PATH}/11111111-1111-4111-8111-111111111111`,
      true,
    );
    rendered.rerender(tree(<RoundDetailScreen />));
    await waitFor(() => expect(connectivity.subscribers().online).toBe(1));

    // When: 通信が戻る。
    connectivity.goOnline();

    // Then: 取り直し、その失敗を出す。
    await waitFor(() =>
      expect(screen.getByText(shared("fetchFailed"))).toBeInTheDocument(),
    );
  });
});
