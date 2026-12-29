// 近射のラウンドの詳細の画面(開いたときの表示、射数のカウンターと射数の欄、完了、メニュー、参加の直後)を、記録の持ち主の実物の上で確かめる。
import { act, screen } from "@testing-library/react";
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
  OTHER_USER,
  serverRound,
  USER,
} from "../ledger/round-records-test-helpers";
import {
  fakeHeaderWidth,
  renderScorecard,
  roundPathOf,
  SERVER_ROUND_ID,
} from "./scorecard-render-test-helpers";

type ServerRound = ReturnType<typeof serverRound>;

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));

const t = translatorFor("rounds");

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

// 入力中の近射のラウンド。`owners`を省くと自分だけが所有者である。
function blankBale(
  arrowCount: number,
  owners: ServerRound["owners"] = serverRound().owners,
): ServerRound {
  return {
    ...serverRound({ id: SERVER_ROUND_ID }),
    owners,
    mode: "blank_bale",
    arrow_count: arrowCount,
    distances: [],
  };
}

// サーバーのラウンドを、取得して開く。
async function openServer(round: ServerRound, search = "") {
  const view = await renderScorecard({ path: roundPathOf(round.id, search) });
  await view.ledger.fetch.single.requested();
  await act(async () => {
    view.ledger.fetch.single.respond(fetched(round));
  });
  await screen.findByTestId("complete-round-button");
  return view;
}

// 近射を開き、以後の変更を送らずに端末の保存へ積むよう、通信を切る。
async function openOffline(round: ServerRound) {
  const view = await openServer(round);
  view.ledger.connectivity.goOffline();
  return view;
}

// 開いてから積んだ変更の、射数の並び。
async function queuedArrowCounts(view: Awaited<ReturnType<typeof openServer>>) {
  await view.records.settled();
  const stored = (await view.ledger.storage.load(USER)).get(SERVER_ROUND_ID);
  return (stored?.entries ?? []).map((entry) =>
    entry.operation.type === "round.updated"
      ? entry.operation.changes.arrowCount
      : entry.operation.type,
  );
}

const arrowCountField = () =>
  screen.getByRole<HTMLInputElement>("textbox", { name: t("arrowCount") });

function stepButton(step: -1 | 1 | 3 | 6) {
  return screen.getByRole("button", {
    name:
      step < 0
        ? t("arrowCountDecrease", { count: String(-step) })
        : t("arrowCountIncrease", { count: String(step) }),
  });
}

function shownState(view: Awaited<ReturnType<typeof openServer>>) {
  const round = view.records.round(SERVER_ROUND_ID);
  if (round.kind !== "shown") throw new Error(round.kind);
  return round.state;
}

describe("近射を開く", () => {
  it("ラウンド編集を開かず、射数の欄と増減のボタンを出し、テンキー・射手の選択欄・距離の追加・ラウンド全体の成績の欄を出さない", async () => {
    // Given

    // When
    await openServer(blankBale(0));

    // Then
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(arrowCountField()).toHaveValue("0");
    for (const step of [-1, 1, 3, 6] as const) {
      expect(stepButton(step)).toBeInTheDocument();
    }
    expect(screen.queryByTestId("round-config-date")).not.toBeInTheDocument();
    expect(screen.queryByTestId("score-button-9")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: t("shooterSelectLabel") }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("add-distance-button")).not.toBeInTheDocument();
    expect(screen.queryByTestId("round-summary")).not.toBeInTheDocument();
  });
});

describe("射数のカウンター", () => {
  it("増減のボタンを押すたびに、増減した後の射数を表示し、その値を1つずつ積む", async () => {
    // Given
    const view = await openOffline(blankBale(10));

    // When
    await view.user.click(stepButton(3));
    const afterIncrease = arrowCountField().value;
    await view.user.click(stepButton(-1));

    // Then
    expect(afterIncrease).toBe("13");
    expect(arrowCountField()).toHaveValue("12");
    expect(await queuedArrowCounts(view)).toEqual([13, 12]);
  });

  const stops: [
    label: string,
    start: number,
    step: -1 | 1 | 3 | 6,
    shown: string,
    counts: number[],
  ][] = [
    ["0で−1を押すと、0のまま積まない", 0, -1, "0", []],
    ["719で+3を押すと、720で止めて積む", 719, 3, "720", [720]],
    ["720で+1を押すと、720のまま積まない", 720, 1, "720", []],
  ];
  it.each(stops)(
    "増減は0と720で止まる: %s",
    async (_label, start, step, shown, counts) => {
      // Given
      const view = await openOffline(blankBale(start));

      // When
      await view.user.click(stepButton(step));

      // Then
      expect(arrowCountField()).toHaveValue(shown);
      expect(await queuedArrowCounts(view)).toEqual(counts);
    },
  );
});

describe("射数の欄", () => {
  it("打ってEnterを押すと、射数を保存する", async () => {
    // Given
    const view = await openOffline(blankBale(12));
    await view.user.clear(arrowCountField());

    // When
    await view.user.type(arrowCountField(), "720{Enter}");

    // Then
    expect(arrowCountField()).toHaveValue("720");
    expect(shownState(view).arrowCount).toBe(720);
    expect(await queuedArrowCounts(view)).toEqual([720]);
  });

  it("打ってフォーカスが外れると、射数を保存する", async () => {
    // Given
    const view = await openOffline(blankBale(12));
    await view.user.clear(arrowCountField());
    await view.user.type(arrowCountField(), "30");

    // When
    await view.user.tab();

    // Then
    expect(await queuedArrowCounts(view)).toEqual([30]);
  });

  it("入力を始めたときと同じ値でEnterを押すと、送らない", async () => {
    // Given
    const view = await openOffline(blankBale(12));

    // When
    await view.user.type(arrowCountField(), "{Enter}");

    // Then
    expect(await queuedArrowCounts(view)).toEqual([]);
  });

  it("720を超える射数は、欄を無効の印にして上限の理由を出し、値とフォーカスを欄に残して保存しない", async () => {
    // Given
    const view = await openOffline(blankBale(12));
    await view.user.clear(arrowCountField());

    // When
    await view.user.type(arrowCountField(), "721{Enter}");

    // Then
    expect(arrowCountField()).toHaveAttribute("aria-invalid", "true");
    expect(arrowCountField()).toHaveAccessibleDescription(
      t("distanceConfigError.tooLarge", { max: "720" }),
    );
    expect(arrowCountField()).toHaveValue("721");
    expect(arrowCountField()).toHaveFocus();
    expect(await queuedArrowCounts(view)).toEqual([]);
  });

  it("0未満の射数は、欄を無効の印にして0以上の理由を出し、値とフォーカスを欄に残して保存しない", async () => {
    // Given
    const view = await openOffline(blankBale(12));
    await view.user.clear(arrowCountField());

    // When
    await view.user.type(arrowCountField(), "-1{Enter}");

    // Then
    expect(arrowCountField()).toHaveAttribute("aria-invalid", "true");
    expect(arrowCountField()).toHaveAccessibleDescription(
      t("countInputError.notNonNegativeInteger"),
    );
    expect(arrowCountField()).toHaveValue("-1");
    expect(arrowCountField()).toHaveFocus();
    expect(await queuedArrowCounts(view)).toEqual([]);
  });

  it("空にしてEnterを押すと、無効にせず、射数0として保存する", async () => {
    // Given
    const view = await openOffline(blankBale(12));
    await view.user.clear(arrowCountField());

    // When
    await view.user.keyboard("{Enter}");

    // Then
    expect(arrowCountField()).not.toHaveAttribute("aria-invalid", "true");
    expect(arrowCountField()).toHaveAccessibleDescription("");
    expect(shownState(view).arrowCount).toBe(0);
    expect(await queuedArrowCounts(view)).toEqual([0]);
  });

  it("入力を始めたときが0なら、空にしてEnterを押しても送らない", async () => {
    // Given
    const view = await openOffline(blankBale(0));
    await view.user.clear(arrowCountField());

    // When
    await view.user.keyboard("{Enter}");

    // Then
    expect(await queuedArrowCounts(view)).toEqual([]);
  });
});

describe("完了", () => {
  it("近射は、確認を出さずに完了にする", async () => {
    // Given
    const view = await openServer(blankBale(10));

    // When
    await view.user.click(screen.getByTestId("complete-round-button"));

    // Then
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(view.navigation.go).toHaveBeenCalledWith(ROUNDS_PATH);
    expect(shownState(view).status).toBe("completed");
  });
});

describe("ヘッダーのメニュー", () => {
  it("近射の所有者には、ヘッダーに幅があっても、「射手管理」と「プリセットとして保存」を出さない", async () => {
    // Given
    const notify = fakeHeaderWidth(200);
    const view = await openServer(blankBale(0));
    notify();
    expect(
      screen.queryByRole("button", { name: t("shooterManage") }),
    ).not.toBeInTheDocument();

    // When
    await view.user.click(screen.getByTestId("round-menu-trigger"));

    // Then
    expect(await screen.findAllByRole("menuitem")).not.toHaveLength(0);
    expect(
      screen.queryByRole("menuitem", { name: t("shooterManage") }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("save-as-preset-trigger"),
    ).not.toBeInTheDocument();
  });
});

describe("参加の直後", () => {
  it("参加の印を付けて開いた近射は、自分に射手の番号が無くても、射手管理のダイアログを開かない", async () => {
    // Given
    const owners = serverRound({ owners: [OTHER_USER, USER] }).owners.map(
      (owner) =>
        owner.user_id === USER ? { ...owner, shooter_number: null } : owner,
    );

    // When
    await openServer(blankBale(0, owners), "?assign=1");

    // Then
    expect(screen.queryByTestId("round-members-dialog")).toBeNull();
  });
});
