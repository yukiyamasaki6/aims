// 詳細の画面の開く手順と表示(取得中・表示・見つからない・オフライン・失敗)を、記録の持ち主の実物の上で確かめる。
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUND_FRAME_PATH } from "@/routes";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  drained,
  failureOf,
  fetched,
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

const t = translatorFor("rounds");
const shared = translatorFor("shared");
const OTHER_ROUND_ID = "22222222-2222-4222-8222-222222222222";

const findRetry = () =>
  screen.findByRole("button", { name: shared("fetchRetry") });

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

describe("端末に保持しているラウンド", () => {
  it("通信を待たずに表示する", async () => {
    // Given

    // When
    await renderScorecard({ prepare: createRound });

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("端末に無いラウンド", () => {
  it("取得まで戻るの枠だけを出し、1回の取得で表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();
    // 取得の結果を待つ間は、見つからない・オフライン・失敗を告げない。
    const announced = [
      t("detailNotFound"),
      shared("offline"),
      shared("fetchRetry"),
    ].filter((text) => screen.queryByText(text) !== null);
    expect(screen.getByRole("link", { name: t("back") })).toBeInTheDocument();

    // When
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });

    // Then
    expect(announced).toEqual([]);
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
    expect(ledger.fetch.single.log).toEqual([SERVER_ROUND_ID]);
  });
});

describe("見つからない・失敗", () => {
  it.each([
    ["枠のプレースホルダー", ROUND_FRAME_PATH],
    ["UUIDでないID", "/rounds/_"],
    ["UUIDの後ろに文字が続くID", `/rounds/${SERVER_ROUND_ID}x`],
    ["UUIDの後ろに階層が続く経路", `/rounds/${SERVER_ROUND_ID}/edit`],
    ["UUIDの前に階層がある経路", `/other/rounds/${SERVER_ROUND_ID}`],
  ])(
    "%sの経路は、問い合わせずに見つからない表示にする",
    async (_label, path) => {
      // Given

      // When
      const { ledger } = await renderScorecard({ path });

      // Then
      expect(await screen.findByText(t("detailNotFound"))).toBeInTheDocument();
      expect(ledger.fetch.single.log).toEqual([]);
    },
  );

  it("取得の失敗は失敗と再試行を出し、再試行の間は失敗の文を残して処理中にし、届くと表示する", async () => {
    // Given
    const { ledger, user } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();
    await act(async () => {
      ledger.fetch.single.respond({ status: "error" });
    });
    await user.click(await findRetry());
    expect(screen.getByText(shared("fetchFailed"))).toBeInTheDocument();
    expect(await findRetry()).toBeDisabled();

    // When
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });

    // Then
    expect(ledger.fetch.single.log).toHaveLength(2);
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });

  it("再試行でラウンドの後に的も取得する間を通して、失敗の文を残す", async () => {
    // Given
    const { ledger, user } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      faces: null,
      prepare: (ledger) => {
        ledger.faces.fetch.mockReturnValue(new Promise<never>(() => {}));
      },
    });
    await ledger.fetch.single.requested();
    await act(async () => {
      ledger.fetch.single.respond({ status: "error" });
    });
    const before = ledger.faces.fetch.mock.calls.length;
    await user.click(await findRetry());

    // When: ラウンドが届き、的の取得を待つ。
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });
    await waitFor(() =>
      expect(ledger.faces.fetch.mock.calls.length).toBeGreaterThan(before),
    );

    // Then
    expect(screen.getByText(shared("fetchFailed"))).toBeInTheDocument();
    expect(await findRetry()).toBeDisabled();
  });
});

describe("オフライン", () => {
  it("端末に無いラウンドはオフラインの表示にし、通信の復帰で取り直して表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      offline: true,
    });
    await ledger.fetch.single.requested();
    await act(async () => {
      ledger.fetch.single.respond({ status: "offline" });
    });
    expect(await screen.findByText(shared("offline"))).toBeInTheDocument();

    // When
    await act(async () => {
      ledger.connectivity.goOnline();
    });
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });

  it("取り直しも再びオフラインになった後、次の復帰でもう1回取り直して表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      offline: true,
    });
    await ledger.fetch.single.requested();
    await act(async () => {
      ledger.fetch.single.respond({ status: "offline" });
    });
    await act(async () => {
      ledger.connectivity.goOnline();
    });
    await act(async () => {
      ledger.connectivity.goOffline();
      ledger.fetch.single.respond({ status: "offline" });
    });

    // When
    await act(async () => {
      ledger.connectivity.goOnline();
    });
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });

    // Then
    expect(ledger.fetch.single.log).toHaveLength(3);
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });

  it("的が無ければ的を取得し、取得できなければオフラインの表示にし、的が届くと表示する", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
      faces: null,
      offline: true,
    });
    await ledger.fetch.single.requested();
    // 記録の持ち主の一括の取得が、的の一覧も取得する。
    await ledger.fetch.bulk.requested();
    const before = ledger.faces.fetch.mock.calls.length;

    // When
    await act(async () => {
      ledger.fetch.single.respond(
        fetched(serverRound({ id: SERVER_ROUND_ID })),
      );
    });

    // Then
    expect(await screen.findByText(shared("offline"))).toBeInTheDocument();
    expect(ledger.faces.fetch).toHaveBeenCalledTimes(before + 1);

    // When
    act(() => ledger.faces.write(seedTargetFaces()));

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("的の一覧が無い", () => {
  it("端末のラウンドは的の取得の失敗を失敗と再試行で示し、再試行で的を取り直して表示する", async () => {
    // Given
    const { ledger, user } = await renderScorecard({
      prepare: (ledger) => {
        createRound(ledger);
        ledger.faces.write(null);
      },
    });
    ledger.faces.fetch.mockResolvedValue({ status: "error" });
    const retry = await screen.findByRole("button", {
      name: shared("fetchRetry"),
    });
    const before = ledger.faces.fetch.mock.calls.length;

    // When
    await user.click(retry);
    await waitFor(() =>
      expect(ledger.faces.fetch.mock.calls.length).toBeGreaterThan(before),
    );
    act(() => ledger.faces.write(seedTargetFaces()));

    // Then
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
  });
});

describe("別のラウンドへ移り、離れた後に結果が届く", () => {
  it("移ると前の手順を捨て、前のラウンドの遅れた結果で表示を変えない", async () => {
    // Given
    const view = await renderScorecard({ path: roundPathOf(SERVER_ROUND_ID) });
    await view.ledger.fetch.single.requested();

    // When
    view.navigate(roundPathOf(OTHER_ROUND_ID));
    await view.ledger.fetch.single.requested(2);
    await act(async () => {
      view.ledger.fetch.single.respond({ status: "error" });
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

describe("作成が拒否される", () => {
  it("作成が未確定の間は表示し、拒否されると本文を空にして待ち、見つからない表示にする", async () => {
    // Given
    const { ledger, navigation } = await renderScorecard({
      prepare: createRound,
    });
    await ledger.send.requested();
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();

    // When: 作成が拒否され、端末の作成の内容が無くなったので、延期の後の取得を呼ぶ。
    await act(async () => {
      ledger.send.respond(failureOf("PT403"));
    });
    await ledger.fetch.single.requested();
    expect(screen.queryByTestId("shot-cell-1-1-1")).toBeNull();
    expect(screen.queryByText(t("detailNotFound"))).toBeNull();
    expect(navigation.waiting()).toBe(true);
    await act(async () => {
      ledger.fetch.single.respond(fetched(null));
    });

    // Then
    expect(ledger.fetch.single.log).toEqual([CREATED_ROUND_ID]);
    await waitFor(() =>
      expect(screen.getByText(t("detailNotFound"))).toBeInTheDocument(),
    );
    expect(navigation.waiting()).toBe(false);
  });
});

describe("画面を離れた後", () => {
  it("的の一覧が失われても、的の取得を要求しない", async () => {
    // Given
    const { ledger, unmount } = await renderScorecard({ prepare: createRound });
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
    unmount();
    await drained(ledger);
    const before = ledger.faces.fetch.mock.calls.length;

    // When
    act(() => ledger.faces.write(null));
    await drained(ledger);

    // Then
    expect(ledger.faces.fetch.mock.calls.length).toBe(before);
  });

  it("作成が拒否されても、ラウンドの取り直しを要求しない", async () => {
    // Given
    const { ledger, unmount } = await renderScorecard({ prepare: createRound });
    await ledger.send.requested();
    expect(await screen.findByTestId("shot-cell-1-1-1")).toBeInTheDocument();
    unmount();

    // When
    await act(async () => {
      ledger.send.respond(failureOf("PT403"));
    });
    await drained(ledger);

    // Then
    expect(ledger.fetch.single.log).toEqual([]);
  });
});
