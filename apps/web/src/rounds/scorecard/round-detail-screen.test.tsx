// 詳細の画面の開く手順と表示(取得中・表示・見つからない・オフライン・失敗)を、記録の持ち主の実物の上で確かめる。
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  failureOf,
  fetched,
  flush,
  serverRound,
} from "../ledger/round-records-test-helpers";
import { seedTargetFaces } from "../rules/target-face-test-helpers";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
  SERVER_ROUND_ID,
} from "./scorecard-render-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));
vi.mock("./round-path", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./round-path")>();
  // 作成したラウンドのID(`id-<数>`)も読み、それ以外は本物に任せる。
  return {
    roundIdOfPath: (pathname: string) =>
      /^\/rounds\/(id-\d+)$/.exec(pathname)?.[1] ??
      actual.roundIdOfPath(pathname),
  };
});

const t = translatorFor("rounds");
const shared = translatorFor("shared");
const OTHER_ROUND_ID = "22222222-2222-4222-8222-222222222222";

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

describe("Y-01・R-D4 端末に保持しているラウンド", () => {
  it("通信を待たずに表示し、表示したときだけ水和の目印を付ける", async () => {
    // Given / When
    const { container } = await renderScorecard({ prepare: createRound });

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
    expect(container.querySelector('[data-hydrated="true"]')).not.toBeNull();
  });
});

describe("R-D6 端末に無いラウンド", () => {
  it("取得まで読み込み中で水和の目印を付けず、取得すると表示する", async () => {
    // Given
    const { ledger, container } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await flush();
    const whileLoading = container.querySelector("[data-hydrated]");

    // When
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
      await flush();
    });

    // Then
    expect(whileLoading).toBeNull();
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("R-D7 見つからない・失敗", () => {
  it("無いラウンドは見つからない表示にする", async () => {
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await flush();

    await act(async () => {
      ledger.fetch.single.respond(fetched(null));
      await flush();
    });

    expect(await screen.findByText(t("detailNotFound"))).toBeInTheDocument();
  });

  it("UUIDでない経路は、問い合わせずに見つからない表示にする", async () => {
    const { ledger } = await renderScorecard({ path: "/rounds/_" });

    expect(await screen.findByText(t("detailNotFound"))).toBeInTheDocument();
    expect(ledger.fetch.single.log).toEqual([]);
  });

  it("取得の失敗は失敗と再試行を出し、再試行で取り直して表示する", async () => {
    // Given
    const { ledger, user } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await flush();
    await act(async () => {
      ledger.fetch.single.respond({ status: "error" });
      await flush();
    });

    // When
    await user.click(
      await screen.findByRole("button", { name: shared("fetchRetry") }),
    );
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
      await flush();
    });

    // Then
    expect(ledger.fetch.single.log).toHaveLength(2);
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("R-D5 オフライン", () => {
  it("端末に無いラウンドはオフラインの表示にし、通信の復帰で取り直して表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      offline: true,
    });
    await flush();
    await act(async () => {
      ledger.fetch.single.respond({ status: "offline" });
      await flush();
    });
    expect(await screen.findByText(shared("fetchOffline"))).toBeInTheDocument();

    // When
    await act(async () => {
      ledger.connectivity.goOnline();
      await flush();
    });
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
      await flush();
    });

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });

  it("的が無ければ的を取得し、取得できなければオフラインの表示にし、的が届くと表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      faces: null,
      offline: true,
    });
    await flush();
    // 記録の持ち主の一括の取得が、的の一覧も取得する。
    const before = ledger.faces.fetch.mock.calls.length;

    // When
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
      await flush();
    });

    // Then
    expect(ledger.faces.fetch).toHaveBeenCalledTimes(before + 1);
    expect(await screen.findByText(shared("fetchOffline"))).toBeInTheDocument();

    // When
    act(() => ledger.faces.write(seedTargetFaces()));

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("S-31 別のラウンドへ移り、離れた後に結果が届く", () => {
  it("移ると前の手順を捨て、前のラウンドの遅れた結果で表示を変えない", async () => {
    // Given
    const view = await renderScorecard({ path: roundPathOf(SERVER_ROUND_ID) });
    await flush();

    // When
    view.navigate(roundPathOf(OTHER_ROUND_ID));
    await flush();
    await act(async () => {
      view.ledger.fetch.single.respond({ status: "error" });
      await flush();
    });

    // Then
    expect(view.ledger.fetch.single.log).toEqual([
      SERVER_ROUND_ID,
      OTHER_ROUND_ID,
    ]);
    expect(
      screen.queryByRole("button", { name: shared("fetchRetry") }),
    ).not.toBeInTheDocument();
  });
});

describe("R-B6 作成が拒否される", () => {
  it("作成が未確定の間は表示し、拒否されると見つからない表示にする", async () => {
    // Given
    const { ledger } = await renderScorecard({ prepare: createRound });
    await flush();
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();

    // When: 作成が拒否され、端末の作成の内容が無くなったので、延期の後の取得を呼ぶ。
    await act(async () => {
      ledger.send.respond(failureOf("PT403"));
      await flush();
    });
    await act(async () => {
      ledger.fetch.single.respond(fetched(null));
      await flush();
    });

    // Then
    expect(ledger.fetch.single.log).toEqual([CREATED_ROUND_ID]);
    await waitFor(() =>
      expect(screen.getByText(t("detailNotFound"))).toBeInTheDocument(),
    );
  });
});
