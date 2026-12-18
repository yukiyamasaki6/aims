// 小計入力の距離を持つラウンドの詳細の画面(入力方式の切り替え、小計の欄、距離の編集、小計の帯、距離の追加、指すマス、完了、成績の欄)を、記録の持ち主の実物の上で確かめる。
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_PATH } from "@/routes";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  fetched,
  serverRound,
  USER,
} from "../ledger/round-records-test-helpers";
import {
  renderScorecard,
  roundPathOf,
  SERVER_ROUND_ID,
} from "./scorecard-render-test-helpers";

type ServerRound = ReturnType<typeof serverRound>;
type ServerDistance = ServerRound["distances"][number];

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const t = translatorFor("rounds");
const shared = translatorFor("shared");

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

// 屋外122cmの的(A1、最高点10)。
const A1 = serverRound().distances[0].target_face_id;

// 70m、6射×6エンド、A1の小計入力の距離。`total`がnullなら未入力。
function totalDistance(
  id: string,
  positionKey: string,
  total: number | null,
): ServerDistance {
  return {
    id,
    position_key: positionKey,
    distance: 70,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: A1,
    is_marked: true,
    mode: "total",
    total,
    shots: [],
  };
}

// 70m、6射×6エンド、A1の素点入力の距離。エンド1から`ends`エンドまでの全てのマスに9点を持つ。
function shotsDistance(
  id: string,
  positionKey: string,
  ends: number,
): ServerDistance {
  return {
    id,
    position_key: positionKey,
    distance: 70,
    total_ends: 6,
    arrows_per_end: 6,
    target_face_id: A1,
    is_marked: true,
    mode: "shots",
    total: null,
    shots: Array.from({ length: ends * 6 }, (_, i) => ({
      distance_id: id,
      end_number: Math.floor(i / 6) + 1,
      shot_number: (i % 6) + 1,
      score_str: "9",
      score_int: 9,
      shooter_number: 1,
      x: null,
      y: null,
    })),
  };
}

// 自分だけが所有する入力中の通常のラウンド。
function roundWith(distances: ServerDistance[]): ServerRound {
  return {
    ...serverRound({ id: SERVER_ROUND_ID }),
    mode: "target",
    arrow_count: null,
    distances,
  };
}

// 70m、6射×6エンド、A1の素点入力の距離。1エンド目に、渡した素点の矢を射順に持つ。
function shotsDistanceWith(
  id: string,
  positionKey: string,
  scores: [scoreStr: string, scoreInt: number][],
): ServerDistance {
  return {
    ...shotsDistance(id, positionKey, 0),
    shots: scores.map(([scoreStr, scoreInt], i) => ({
      distance_id: id,
      end_number: 1,
      shot_number: i + 1,
      score_str: scoreStr,
      score_int: scoreInt,
      shooter_number: 1,
      x: null,
      y: null,
    })),
  };
}

// サーバーのラウンドを、取得して開く。
async function openServer(round: ServerRound) {
  const view = await renderScorecard({ path: roundPathOf(round.id) });
  await view.ledger.fetch.single.requested();
  await act(async () => {
    view.ledger.fetch.single.respond(fetched(round));
  });
  await screen.findByTestId("distance-summary-1");
  return view;
}

// サーバーのラウンドを開き、以後の変更を送らずに端末の保存へ積むよう、通信を切る。
async function openOffline(round: ServerRound) {
  const view = await openServer(round);
  view.ledger.connectivity.goOffline();
  return view;
}

// 開いてから積んだ変更(送っていないもの)。
async function queued(view: Awaited<ReturnType<typeof openServer>>) {
  await view.records.settled();
  const stored = (await view.ledger.storage.load(USER)).get(SERVER_ROUND_ID);
  return stored?.entries.map((entry) => entry.operation) ?? [];
}

// 1つ目の距離の、入力方式を切り替えるオンオフと、小計の欄。
const modeSwitch = () => screen.getByTestId("distance-subtotal-only-1");
const totalField = () =>
  screen.getByTestId<HTMLInputElement>("distance-total-1");

function shownState(view: Awaited<ReturnType<typeof openServer>>) {
  const round = view.records.round(SERVER_ROUND_ID);
  if (round.kind !== "shown") throw new Error(round.kind);
  return round.state;
}

function pointed() {
  return document
    .querySelector('[data-ring="cell"]')
    ?.getAttribute("data-testid");
}

describe("入力方式の切り替え", () => {
  it("未入力の距離で「小計のみ」をオンにすると、確認せずに小計の欄へ切り替え、入力方式だけの変更を1つ積む", async () => {
    // Given
    const view = await openOffline(roundWith([shotsDistance("d-1", "a", 0)]));

    // When
    await view.user.click(modeSwitch());

    // Then
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(modeSwitch()).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("shot-cell-1-1-1")).not.toBeInTheDocument();
    expect(totalField()).toBeInTheDocument();
    const operations = await queued(view);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toHaveProperty("changes", { mode: "total" });
  });

  it("素点のある距離で「小計のみ」をオンにすると、確認し、切り替えると素点の和を小計の欄に引き継いでマスを消す", async () => {
    // Given
    const view = await openOffline(
      roundWith([
        shotsDistanceWith("d-1", "a", [
          ["10", 10],
          ["9", 9],
          ["M", 0],
        ]),
      ]),
    );
    await view.user.click(modeSwitch());
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("modeSwitchToTotalTitle"));
    expect(dialog).toHaveTextContent(t("modeSwitchToTotalDescription"));

    // When
    await view.user.click(
      within(dialog).getByRole("button", { name: t("modeSwitchConfirm") }),
    );

    // Then
    expect(totalField()).toHaveValue("19");
    expect(screen.queryByTestId("shot-cell-1-1-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("round-summary")).toHaveTextContent(
      t("roundTotal", { total: "19" }),
    );
    expect(shownState(view).shots).toEqual([]);
    const operations = await queued(view);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toHaveProperty("changes", { mode: "total" });
  });

  it("小計を入力した距離で「小計のみ」をオフにすると、確認し、切り替えると小計を消して空のマスにする", async () => {
    // Given
    const view = await openOffline(roundWith([totalDistance("d-1", "a", 300)]));
    await view.user.click(modeSwitch());
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("modeSwitchToShotsTitle"));
    expect(dialog).toHaveTextContent(t("modeSwitchToShotsDescription"));

    // When
    await view.user.click(
      within(dialog).getByRole("button", { name: t("modeSwitchConfirm") }),
    );

    // Then
    expect(modeSwitch()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("shot-cell-1-1-1")).toBeInTheDocument();
    expect(screen.queryByTestId("distance-total-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("distance-summary-1")).toHaveTextContent(
      t("distanceSubtotal", { total: "0" }),
    );
    const operations = await queued(view);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toHaveProperty("changes", { mode: "shots" });
  });

  it("確認を取り消すと、入力方式も素点も変えず、変更を積まない", async () => {
    // Given
    const view = await openOffline(
      roundWith([
        shotsDistanceWith("d-1", "a", [
          ["10", 10],
          ["9", 9],
          ["M", 0],
        ]),
      ]),
    );
    await view.user.click(modeSwitch());
    const dialog = await screen.findByRole("dialog");

    // When
    await view.user.click(
      within(dialog).getByRole("button", { name: shared("confirmCancel") }),
    );

    // Then
    expect(modeSwitch()).toHaveAttribute("aria-checked", "false");
    expect(shownState(view).shots).toHaveLength(3);
    expect(await queued(view)).toEqual([]);
  });
});

describe("小計の欄", () => {
  it("打ってEnterを押すと、小計を保存し、ラウンドの合計に反映する", async () => {
    // Given
    const view = await openOffline(
      roundWith([totalDistance("d-1", "a", null)]),
    );

    // When
    await view.user.type(totalField(), "300{Enter}");

    // Then
    expect(totalField()).toHaveValue("300");
    expect(screen.getByTestId("round-summary")).toHaveTextContent(
      t("roundTotal", { total: "300" }),
    );
    const operations = await queued(view);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toHaveProperty("changes", { total: 300 });
  });

  it("打ってフォーカスが外れると、小計を保存する", async () => {
    // Given
    const view = await openOffline(
      roundWith([totalDistance("d-1", "a", null)]),
    );
    await view.user.type(totalField(), "300");

    // When
    await view.user.tab();

    // Then
    const operations = await queued(view);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toHaveProperty("changes", { total: 300 });
  });

  it("入力を始めたときと同じ値でEnterを押すと、送らない", async () => {
    // Given
    const view = await openOffline(roundWith([totalDistance("d-1", "a", 300)]));

    // When
    await view.user.type(totalField(), "{Enter}");

    // Then
    expect(await queued(view)).toEqual([]);
  });

  it("満点を超える小計は、欄を無効の印にして上限の理由を出し、値とフォーカスを欄に残して保存しない", async () => {
    // Given
    const view = await openOffline(
      roundWith([totalDistance("d-1", "a", null)]),
    );

    // When
    await view.user.type(totalField(), "361{Enter}");

    // Then
    expect(totalField()).toHaveAttribute("aria-invalid", "true");
    expect(totalField()).toHaveAccessibleDescription(
      t("distanceConfigError.tooLarge", { max: "360" }),
    );
    expect(totalField()).toHaveValue("361");
    expect(totalField()).toHaveFocus();
    expect(await queued(view)).toEqual([]);
  });

  it("0未満の小計は、欄を無効の印にして0以上の理由を出し、値とフォーカスを欄に残して保存しない", async () => {
    // Given
    const view = await openOffline(
      roundWith([totalDistance("d-1", "a", null)]),
    );

    // When
    await view.user.type(totalField(), "-1{Enter}");

    // Then
    expect(totalField()).toHaveAttribute("aria-invalid", "true");
    expect(totalField()).toHaveAccessibleDescription(
      t("countInputError.notNonNegativeInteger"),
    );
    expect(totalField()).toHaveValue("-1");
    expect(totalField()).toHaveFocus();
    expect(await queued(view)).toEqual([]);
  });

  it("空にした小計は、空に戻さず、欄を無効の印にして0以上の理由を出し、保存しない", async () => {
    // Given
    const view = await openOffline(roundWith([totalDistance("d-1", "a", 300)]));
    await view.user.clear(totalField());

    // When
    await view.user.keyboard("{Enter}");

    // Then
    expect(totalField()).toHaveAttribute("aria-invalid", "true");
    expect(totalField()).toHaveAccessibleDescription(
      t("countInputError.notNonNegativeInteger"),
    );
    expect(totalField()).toHaveFocus();
    expect(await queued(view)).toEqual([]);
  });

  it("欄を押すと、カーソルを値の末尾に置く", async () => {
    // Given
    const view = await openServer(roundWith([totalDistance("d-1", "a", 300)]));

    // When
    await view.user.pointer({
      target: totalField(),
      offset: 0,
      keys: "[MouseLeft]",
    });

    // Then
    await waitFor(() => {
      expect(totalField().selectionStart).toBe(3);
      expect(totalField().selectionEnd).toBe(3);
    });
  });
});

describe("小計入力の距離の編集", () => {
  it("入力した小計が満点を超える構成で保存すると、小計の理由を示して保存しない", async () => {
    // Given
    const view = await openOffline(roundWith([totalDistance("d-1", "a", 300)]));
    await view.user.click(screen.getByTestId("distance-config-toggle-1"));
    const ends = await screen.findByTestId("distance-config-total-ends-1");
    await view.user.clear(ends);
    await view.user.type(ends, "4");

    // When
    await view.user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(
      screen.getByTestId("distance-config-shots-unfit-1"),
    ).toHaveTextContent(t("distanceConfigError.totalUnfit"));
    expect(shownState(view).distances[0].total_ends).toBe(6);
    expect(await queued(view)).toEqual([]);
  });
});

describe("小計の帯と成績の欄", () => {
  it("未入力の小計入力の距離は、帯に小計の値を出さず、平均を「-」にし、ラウンドの合計は0にする", async () => {
    // Given

    // When
    await openServer(roundWith([totalDistance("d-1", "a", null)]));

    // Then
    const card = screen.getByTestId("distance-summary-1");
    expect(card).toHaveTextContent(t("scoreAverage", { average: "-" }));
    expect(card).not.toHaveTextContent(t("distanceSubtotal", { total: "0" }));
    expect(totalField()).toHaveValue("");
    expect(screen.getByTestId("round-summary")).toHaveTextContent(
      t("roundTotal", { total: "0" }),
    );
  });

  it("射った本数の和が0のラウンドは、成績の欄の平均を「-」にする", async () => {
    // Given

    // When
    await openServer(
      roundWith([
        totalDistance("d-1", "a", null),
        shotsDistance("d-2", "b", 0),
      ]),
    );

    // Then
    expect(screen.getByTestId("round-summary")).toHaveTextContent(
      t("scoreAverage", { average: "-" }),
    );
  });

  it("小計入力の距離があるラウンドは、合計と平均を出し、ラウンドと小計入力の距離のX数・最高点数を出さない", async () => {
    // Given

    // When
    await openServer(
      roundWith([shotsDistance("d-1", "a", 5), totalDistance("d-2", "b", 300)]),
    );

    // Then
    const summary = screen.getByTestId("round-summary");
    expect(summary).toHaveTextContent(t("roundTotal", { total: "570" }));
    expect(summary).toHaveTextContent(t("scoreAverage", { average: "8.64" }));
    expect(screen.queryByTestId("round-top-scores")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("distance-top-scores-2"),
    ).not.toBeInTheDocument();
  });
});

describe("距離の追加", () => {
  it("最後の距離が小計入力の距離なら、追加した距離も小計入力の距離にし、マスの代わりに小計の欄を出す", async () => {
    // Given
    const view = await openServer(roundWith([totalDistance("d-1", "a", 300)]));

    // When
    await view.user.click(screen.getByTestId("add-distance-button"));

    // Then
    expect(await screen.findByTestId("distance-total-2")).toBeInTheDocument();
    expect(shownState(view).distances[1].mode).toBe("total");
    expect(screen.queryByTestId("shot-cell-2-1-1")).not.toBeInTheDocument();
  });
});

describe("開いたときに指すマス", () => {
  it("最初の距離が小計入力の距離なら、それを飛ばして次の距離の最初のマスを指す", async () => {
    // Given

    // When
    await openServer(
      roundWith([
        totalDistance("d-1", "a", null),
        shotsDistance("d-2", "b", 0),
      ]),
    );

    // Then
    expect(pointed()).toBe("shot-cell-2-1-1");
  });
});

describe("完了", () => {
  it("小計を入力し、ほかの距離のマスが埋まっていれば、確認せずに完了にする", async () => {
    // Given
    const view = await openServer(
      roundWith([totalDistance("d-1", "a", 300), shotsDistance("d-2", "b", 6)]),
    );

    // When
    await view.user.click(screen.getByTestId("complete-round-button"));

    // Then
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(view.navigation.go).toHaveBeenCalledWith(ROUNDS_PATH);
    expect(shownState(view).status).toBe("completed");
  });

  it("未入力の小計入力の距離があれば、ほかのマスが埋まっていても、未入力のスコアの確認を出す", async () => {
    // Given
    const view = await openServer(
      roundWith([
        totalDistance("d-1", "a", null),
        shotsDistance("d-2", "b", 6),
      ]),
    );

    // When
    await view.user.click(screen.getByTestId("complete-round-button"));

    // Then
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(t("completionConfirmation.unfilledCells")),
    ).toBeInTheDocument();
    expect(shownState(view).status).toBe("in_progress");
  });
});
