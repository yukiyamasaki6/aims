// 表示できるラウンドの画面(点数の入力、距離と設定の編集、完了・削除・外れる、読むだけ)を、記録の持ち主の実物の上で確かめる。
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { ROUNDS_HISTORY_PATH, ROUNDS_PATH } from "@/routes";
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
  CREATED_ROUND_ID,
  createRound,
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

// 作成したラウンド(70m、6射×6エンド)を開く。
async function openCreated(options: { search?: string } = {}) {
  const view = await renderScorecard({
    path: roundPathOf(CREATED_ROUND_ID, options.search),
    prepare: createRound,
  });
  await screen.findByTestId("shot-cell-1-1-1");
  return view;
}

// サーバーのラウンドを、取得して開く。
async function openServer(round: ServerRound, search = "") {
  const view = await renderScorecard({ path: roundPathOf(round.id, search) });
  await view.ledger.fetch.single.requested();
  await act(async () => {
    view.ledger.fetch.single.respond(fetched(round));
  });
  await screen.findByTestId("shot-cell-1-1-1");
  return view;
}

function pointed() {
  return document
    .querySelector('[data-ring="cell"]')
    ?.getAttribute("data-testid");
}

// テンキーが開いている(何かのマスを指している)か。縦向きでは、開いている間だけ下端の枠がテンキーの高さを取る。
function keypadIsOpen() {
  return screen.getByTestId("bottom-frame").style.minHeight !== "0px";
}

describe("点数の入力", () => {
  it("入力中のラウンドは最初の空のマスを指し、点数を書くと次のマスへ進み、合計・小計・エンドの小計がすぐ変わる", async () => {
    // Given
    const { user } = await openCreated();
    const first = screen.getByTestId("shot-cell-1-1-1");
    expect(first).toHaveAttribute("data-empty", "true");
    expect(pointed()).toBe("shot-cell-1-1-1");

    // When
    await user.click(screen.getByTestId("score-button-9"));

    // Then
    expect(first).toHaveTextContent("9");
    expect(first).not.toHaveAttribute("data-empty");
    expect(pointed()).toBe("shot-cell-1-1-2");
    expect(screen.getByTestId("round-summary")).toHaveTextContent(
      `${t("roundTotal")}9`,
    );
    expect(screen.getByTestId("distance-summary-1")).toHaveTextContent(
      `${t("distanceSubtotal")}9`,
    );
    expect(screen.getByTestId("end-subtotal-1-1")).toHaveTextContent("9");
  });

  it("戻すと前の値に戻ってそのマスを指し、空のマスでもクリアは押せる", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));
    const cell = screen.getByTestId("shot-cell-1-1-1");

    // When
    await user.click(screen.getByTestId("score-button-undo"));

    // Then
    expect(cell).toHaveAttribute("data-empty", "true");
    expect(pointed()).toBe("shot-cell-1-1-1");
    expect(screen.getByTestId("score-button-clear")).toBeEnabled();
  });

  it("進むと書き直す", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));
    await user.click(screen.getByTestId("score-button-undo"));

    // When
    await user.click(screen.getByTestId("score-button-redo"));

    // Then
    expect(screen.getByTestId("shot-cell-1-1-1")).toHaveTextContent("9");
    expect(screen.getByTestId("score-button-redo")).toBeDisabled();
  });

  it("進むで書き直した矢のマスを指し、クリアで消す", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));
    await user.click(screen.getByTestId("score-button-undo"));
    await user.click(screen.getByTestId("score-button-redo"));

    // When
    await user.click(screen.getByTestId("score-button-clear"));

    // Then
    expect(screen.getByTestId("shot-cell-1-1-1")).toHaveAttribute(
      "data-empty",
      "true",
    );
    expect(pointed()).toBe("shot-cell-1-1-1");
  });

  it("テンキーを格納すると何も指さず、マスを押すとそのマスを指す", async () => {
    // Given
    const { user } = await openCreated();

    // When
    await user.click(screen.getByTestId("keypad-toggle"));
    const closed = pointed();
    await user.click(screen.getByTestId("shot-cell-1-2-3"));

    // Then
    expect(closed).toBeUndefined();
    expect(pointed()).toBe("shot-cell-1-2-3");
  });

  it("横向きでは側パネルにテンキーを出し、閉じると何も指さない", async () => {
    // Given
    viewport.setLandscape(true);
    const { user } = await openCreated();

    // When
    await user.click(screen.getByTestId("keypad-panel-close"));

    // Then
    expect(screen.getByTestId("keypad-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("keypad-toggle")).not.toBeInTheDocument();
    expect(pointed()).toBeUndefined();
  });
});

// 矢を入れた2つの距離(各6射×6エンド)のラウンドを開く。マスは[距離の番号, エンド, 射]。
type CellKey = readonly [distance: number, end: number, shot: number];

function cellsOf(distance: number, ends: readonly number[]): CellKey[] {
  return ends.flatMap((end) =>
    [1, 2, 3, 4, 5, 6].map((shot): CellKey => [distance, end, shot]),
  );
}

async function openWithShots(cells: readonly CellKey[]) {
  const view = await renderScorecard({
    path: roundPathOf(CREATED_ROUND_ID),
    prepare: (ledger) => {
      const roundId = createRound(ledger);
      ledger.records.addDistance(roundId);
      const shown = ledger.records.round(roundId);
      const distances = shown.kind === "shown" ? shown.state.distances : [];
      for (const [distance, end, shot] of cells) {
        ledger.records.setShot(
          roundId,
          {
            distanceId: distances[distance - 1].id,
            endNumber: end,
            shotNumber: shot,
          },
          { scoreStr: "9", scoreInt: 9, shooterNumber: 1, x: null, y: null },
        );
      }
    },
  });
  await screen.findByTestId("shot-cell-2-1-1");
  return view;
}

describe("指すマス", () => {
  it.each<[string, CellKey[], string | undefined]>([
    ["矢が無ければ、最初の距離のエンド1のマス1", [], "shot-cell-1-1-1"],
    [
      "エンドの途中の空のマスを、後ろのエンドに矢があっても",
      [
        [1, 1, 1],
        [1, 2, 1],
      ],
      "shot-cell-1-1-2",
    ],
    [
      "エンドが埋まっていれば、次のエンドのマス1",
      cellsOf(1, [1]),
      "shot-cell-1-2-1",
    ],
    [
      "エンドの最後のマスだけが空なら、そのマス",
      [1, 2, 3, 4, 5].map((shot): CellKey => [1, 1, shot]),
      "shot-cell-1-1-6",
    ],
    [
      "距離の最後のエンドだけが空なら、そのエンドのマス1",
      cellsOf(1, [1, 2, 3, 4, 5]),
      "shot-cell-1-6-1",
    ],
    [
      "最初の距離が埋まっていれば、次の距離のエンド1のマス1",
      cellsOf(1, [1, 2, 3, 4, 5, 6]),
      "shot-cell-2-1-1",
    ],
    [
      "全ての距離が埋まっていれば、何も",
      [...cellsOf(1, [1, 2, 3, 4, 5, 6]), ...cellsOf(2, [1, 2, 3, 4, 5, 6])],
      undefined,
    ],
  ])(
    "入力中のラウンドを開くと、空の最初のマスとして、%sを指す",
    async (_label, cells, expected) => {
      // Given

      // When
      await openWithShots(cells);

      // Then
      expect(pointed()).toBe(expected);
      expect(keypadIsOpen()).toBe(expected !== undefined);
    },
  );

  it.each<[string, CellKey[], string, string | undefined]>([
    ["次が空のマスなら、そのマス", [], "1-1-1", "shot-cell-1-1-2"],
    [
      "次が記録済みでも、後ろの空のマスへ飛ばず、次のマス",
      [[1, 1, 2]],
      "1-1-1",
      "shot-cell-1-1-2",
    ],
    [
      "記録済みのマスを直しても、次のマス",
      [[1, 1, 1]],
      "1-1-1",
      "shot-cell-1-1-2",
    ],
    [
      "エンドの最後のマスなら、次のエンドのマス1",
      [[1, 2, 1]],
      "1-1-6",
      "shot-cell-1-2-1",
    ],
    [
      "距離の最後のマスなら、前のマスや次の距離に空きがあっても何も",
      [],
      "1-6-6",
      undefined,
    ],
    ["記録済みの最後のマスを直しても何も", [[1, 6, 6]], "1-6-6", undefined],
  ])("点数を書くと、%sを指す", async (_label, cells, target, expected) => {
    // Given
    const { user } = await openWithShots(cells);
    await user.click(screen.getByTestId(`shot-cell-${target}`));

    // When
    await user.click(screen.getByTestId("score-button-9"));

    // Then
    expect(pointed()).toBe(expected);
    expect(keypadIsOpen()).toBe(expected !== undefined);
  });

  it.each<[string, CellKey[], string, string]>([
    ["記録済みのマスなら、前のマス", [[1, 1, 2]], "1-1-2", "1-1-1"],
    ["空のマスでも、前のマス", [], "1-1-2", "1-1-1"],
    ["エンドの最初のマスなら、前のエンドの最後のマス", [], "1-2-1", "1-1-6"],
    ["距離の最初のマスなら、同じマス", [[1, 1, 1]], "1-1-1", "1-1-1"],
    [
      "次の距離の最初のマスなら、前の距離へ移らず、同じマス",
      [[2, 1, 1]],
      "2-1-1",
      "2-1-1",
    ],
  ])(
    "クリアすると、マスを空にして、%sを指す",
    async (_label, cells, target, expected) => {
      // Given
      const { user } = await openWithShots(cells);
      await user.click(screen.getByTestId(`shot-cell-${target}`));

      // When
      await user.click(screen.getByTestId("score-button-clear"));

      // Then
      expect(screen.getByTestId(`shot-cell-${target}`)).toHaveAttribute(
        "data-empty",
        "true",
      );
      expect(pointed()).toBe(`shot-cell-${expected}`);
    },
  );

  it.each<[string, string, string, string | undefined]>([
    [
      "エンド数の最後のエンドのマス",
      "total-ends",
      "shot-cell-1-3-1",
      "shot-cell-1-3-1",
    ],
    ["エンド数の外のマス", "total-ends", "shot-cell-1-4-1", undefined],
    ["射数/エンドの最後のマス", "arrows", "shot-cell-1-1-3", "shot-cell-1-1-3"],
    ["射数/エンドの外のマス", "arrows", "shot-cell-1-1-4", undefined],
  ])(
    "%sを指して、その項目を3に縮めて保存すると、範囲に残れば指したまま、外れれば何も指さない",
    async (_label, field, target, expected) => {
      // Given
      const { user } = await openWithShots([]);
      await user.click(screen.getByTestId(target));

      // When
      await user.click(screen.getByTestId("distance-config-toggle-1"));
      const input = await screen.findByTestId(`distance-config-${field}-1`);
      await user.clear(input);
      await user.type(input, "3");
      await user.click(screen.getByTestId("distance-config-save-1"));

      // Then
      expect(pointed()).toBe(expected);
      expect(keypadIsOpen()).toBe(expected !== undefined);
    },
  );
});

type Box = { top: number; bottom: number };

// jsdomは寸法を測れないため、追従が読む要素の矩形をスタブで与える(矩形の無い要素は0)。
// スクロールの領域は84〜516で、上下に16の余白を持つため、見えるべき範囲は100〜500になる。
// `row`は距離1のエンド2の行、固定表示は合計の帯と、各距離の小計の帯(下端のみ指定)である。
function stubLayout(layout: {
  row: Box;
  summaryBottom?: number;
  subtotalBottoms?: Record<string, number>;
}) {
  const subtotalBottoms = layout.subtotalBottoms ?? {};
  return vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      const rect = (top: number, bottom: number) =>
        ({ top, bottom }) as DOMRect;
      if (this.hasAttribute("data-follow-container")) return rect(84, 516);
      if (this.getAttribute("data-testid") === "end-row-1-2") {
        return rect(layout.row.top, layout.row.bottom);
      }
      if (this.hasAttribute("data-sticky-inset")) {
        const card = this.closest("[data-distance-card]");
        const bottom = card
          ? subtotalBottoms[card.getAttribute("data-testid") ?? ""]
          : layout.summaryBottom;
        return rect((bottom ?? 0) - 40, bottom ?? 0);
      }
      return rect(0, 0);
    });
}

// 追従を見るため、2つの距離を開き、距離1のエンド1(指す行)から、エンド2のマスを押して、その後のスクロールを返す。
async function followedAfterPointing(layout: Parameters<typeof stubLayout>[0]) {
  const { user } = await openWithShots([]);
  stubLayout(layout);
  const scrollBy = vi.mocked(Element.prototype.scrollBy);
  scrollBy.mockClear();
  await user.click(screen.getByTestId("shot-cell-1-2-1"));
  return scrollBy;
}

describe("指す行への追従", () => {
  it.each<[string, Box, number | null]>([
    ["見える範囲に収まる", { top: 200, bottom: 240 }, null],
    ["見える範囲の端にちょうど接する", { top: 100, bottom: 500 }, null],
    ["下に2はみ出す", { top: 462, bottom: 502 }, 2],
    ["上に2はみ出す", { top: 98, bottom: 138 }, -2],
    [
      "上下の両方にはみ出す(下に隠れる分を優先する)",
      { top: 90, bottom: 510 },
      10,
    ],
  ])(
    "押したマスの行が%sとき、はみ出した分だけスクロールし、収まっていれば動かさない",
    async (_label, row, expected) => {
      // Given
      // 縦向きはテンキーの上端の線の分だけ下端が上がるため、線の無い横向きで境界を確かめる。
      viewport.setLandscape(true);

      // When
      const scrollBy = await followedAfterPointing({ row });

      // Then
      if (expected === null) {
        expect(scrollBy).not.toHaveBeenCalled();
      } else {
        expect(scrollBy).toHaveBeenCalledWith({
          top: expected,
          behavior: "smooth",
        });
      }
    },
  );

  it("合計の帯と同じ距離の小計の帯の下に隠れる行は見せ、別の距離の小計の帯は見ない", async () => {
    // Given

    // When
    const scrollBy = await followedAfterPointing({
      row: { top: 150, bottom: 190 },
      summaryBottom: 140,
      subtotalBottoms: { "distance-summary-1": 160, "distance-summary-2": 300 },
    });

    // Then
    expect(scrollBy).toHaveBeenCalledWith({ top: -10, behavior: "smooth" });
  });
});

// 他の端末が記録した矢が、取り直しで届く。
async function deliverShots(
  ledger: Awaited<ReturnType<typeof openServer>>["ledger"],
  shots: NonNullable<Parameters<typeof serverRound>[0]>["shots"],
) {
  const refreshing = ledger.records.refresh(SERVER_ROUND_ID);
  await ledger.fetch.single.requested();
  await act(async () => {
    ledger.fetch.single.respond(
      fetched(serverRound({ id: SERVER_ROUND_ID, shots })),
    );
    await refreshing;
  });
}

describe("他の端末の変化と、指すマスへの追従", () => {
  it("利用者の操作では指す行へ追従し、他の端末の矢が届いても指すマスを動かさず、追従しない", async () => {
    // Given
    const round = serverRound({ id: SERVER_ROUND_ID });
    const { user, ledger } = await openServer(round);
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    scrollBy.mockClear();
    await user.click(screen.getByTestId("shot-cell-1-2-2"));
    const followed = scrollBy.mock.calls.length;
    scrollBy.mockClear();

    // When
    await deliverShots(ledger, [
      {
        end_number: 2,
        shot_number: 2,
        score_str: "X",
        score_int: 10,
        shooter_number: 1,
      },
    ]);

    // Then
    expect(followed).toBeGreaterThan(0);
    expect(screen.getByTestId("shot-cell-1-2-2")).toHaveTextContent("X");
    expect(pointed()).toBe("shot-cell-1-2-2");
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("自分が指している空のマスへ他の射手の矢が届くと、選択欄はその矢の射手になり、書くとその射手の矢のまま点数が替わる", async () => {
    // Given
    const { user, ledger } = await openServer(
      serverRound({ id: SERVER_ROUND_ID }),
    );
    await user.click(screen.getByTestId("shot-cell-1-2-2"));

    // When
    await deliverShots(ledger, [
      {
        end_number: 1,
        shot_number: 1,
        score_str: "9",
        score_int: 9,
        shooter_number: 1,
      },
      {
        end_number: 2,
        shot_number: 2,
        score_str: "X",
        score_int: 10,
        shooter_number: 2,
      },
    ]);
    const selected = screen.getByRole("combobox", {
      name: t("shooterSelectLabel"),
    }).textContent;
    await user.click(screen.getByTestId("score-button-8"));

    // Then
    expect(selected).toContain(t("shooterLabel", { number: "2" }));
    expect(screen.getByTestId("shot-cell-1-2-2")).toHaveTextContent("82");
  });
});

// 点数の入力の操作。数字は点数のキー(`9`、`X`)、`cell:距離-エンド-射`はマスを押す、`shooter:N`は射手の選択、`undo`・`redo`・`clear`は同名のキー。
// `place`は的入力に切り替えて的の中心をマウスで押して離し、テンキー入力に戻す(中心は全ての的でXか最高点の帯)。
type InputOperation = string;

async function perform(
  user: Awaited<ReturnType<typeof openCreated>>["user"],
  operations: readonly InputOperation[],
) {
  for (const operation of operations) {
    const [kind, argument] = operation.split(":");
    if (kind === "cell") {
      await user.click(screen.getByTestId(`shot-cell-${argument}`));
    } else if (kind === "place") {
      await user.click(screen.getByTestId("keypad-input-toggle"));
      const target = screen.getByTestId("target-input");
      const rect = { left: 0, top: 0, width: 300, height: 400 };
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
        ...rect,
        x: 0,
        y: 0,
        right: 300,
        bottom: 400,
        toJSON: () => rect,
      });
      const center = { pointerId: 1, pointerType: "mouse", button: 0 };
      fireEvent.pointerDown(target, { ...center, clientX: 150, clientY: 200 });
      fireEvent.pointerUp(target, { ...center, clientX: 150, clientY: 200 });
      await user.click(screen.getByTestId("keypad-input-toggle"));
    } else if (kind === "shooter") {
      await user.click(
        screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
      );
      await user.click(
        await screen.findByRole("option", {
          name: t("shooterLabel", { number: argument }),
        }),
      );
    } else {
      await user.click(screen.getByTestId(`score-button-${kind}`));
    }
  }
}

// マスの表示。空のマスは空文字、射手が2種類以上のときは点数に射手の番号が続く。
function cellText(key: string) {
  const cell = screen.getByTestId(`shot-cell-${key}`);
  return cell.hasAttribute("data-empty") ? "" : cell.textContent;
}

describe("点数の入力の操作列", () => {
  it.each<
    [
      string,
      InputOperation[],
      Record<string, string>,
      { undo: boolean; redo: boolean },
      // 着弾位置を持ち続けるマス(距離1、`エンド-射`)。
      placed?: string,
    ]
  >([
    [
      "戻した後に別の点数を書くと、そのマスは新しい点数になり、進むは使えない",
      ["9", "undo", "8"],
      { "1-1-1": "8", "1-1-2": "" },
      { undo: true, redo: false },
    ],
    [
      "戻すを続けると、書いた順の逆に戻る",
      ["9", "8", "undo", "undo"],
      { "1-1-1": "", "1-1-2": "" },
      { undo: false, redo: true },
    ],
    [
      "戻した分だけ進むと、書いた順に書き直す",
      ["9", "8", "undo", "undo", "redo", "redo"],
      { "1-1-1": "9", "1-1-2": "8" },
      { undo: true, redo: false },
    ],
    [
      "クリアを戻すと、消した矢が戻る",
      ["9", "cell:1-1-1", "clear", "undo"],
      { "1-1-1": "9" },
      { undo: true, redo: true },
    ],
    [
      "クリアを続けて押すと後ろから順に消え、戻すは最後に消した矢を戻す",
      ["9", "8", "clear", "clear", "clear", "undo"],
      { "1-1-1": "9", "1-1-2": "" },
      { undo: true, redo: true },
    ],
    [
      "空のマスのクリアは、戻すの対象にならず、進むを残す",
      ["9", "undo", "cell:1-1-3", "clear", "redo"],
      { "1-1-1": "9" },
      { undo: true, redo: false },
    ],
    [
      "矢のあるマスで射手を変えると、点数と着弾位置を変えずにその矢の射手だけが変わる",
      ["place", "8", "cell:1-1-1", "shooter:2"],
      { "1-1-1": "X2", "1-1-2": "81" },
      { undo: true, redo: false },
      "1-1-1",
    ],
    [
      "射手の変更を戻すと、その矢の射手が元に戻る",
      ["9", "8", "cell:1-1-1", "shooter:2", "undo"],
      { "1-1-1": "9", "1-1-2": "8" },
      { undo: true, redo: true },
    ],
    [
      "空のマスを指して射手を変えても、何も書かず、戻すの対象にならない",
      ["9", "shooter:2", "undo"],
      { "1-1-1": "", "1-1-2": "" },
      { undo: false, redo: true },
    ],
    [
      "矢のあるマスを押した後に空のマスを押して書くと、押した矢の射手で書く",
      ["9", "shooter:2", "8", "cell:1-1-1", "cell:1-1-3", "7"],
      { "1-1-1": "91", "1-1-2": "82", "1-1-3": "71" },
      { undo: true, redo: false },
    ],
    [
      "射手を変えた矢へ戻すと、その射手が選択になり、次に空のマスへその射手で書く",
      ["9", "8", "cell:1-1-1", "shooter:2", "undo", "cell:1-1-3", "7"],
      { "1-1-1": "9", "1-1-2": "8", "1-1-3": "7" },
      { undo: true, redo: false },
    ],
    [
      "射手を変えた矢へ進むと、その射手が選択になり、次に空のマスへその射手で書く",
      ["9", "8", "cell:1-1-1", "shooter:2", "undo", "redo", "cell:1-1-3", "7"],
      { "1-1-1": "92", "1-1-2": "81", "1-1-3": "72" },
      { undo: true, redo: false },
    ],
  ])("%s", async (_label, operations, cells, buttons, placed) => {
    // Given
    const { user, records } = await openCreated();

    // When
    await perform(user, operations);

    // Then
    for (const [key, text] of Object.entries(cells)) {
      expect(cellText(key)).toBe(text);
    }
    expect(screen.getByTestId("score-button-undo")).toHaveProperty(
      "disabled",
      !buttons.undo,
    );
    expect(screen.getByTestId("score-button-redo")).toHaveProperty(
      "disabled",
      !buttons.redo,
    );
    if (placed) {
      const round = records.round(CREATED_ROUND_ID);
      const state = round.kind === "shown" ? round.state : null;
      const [end, shot] = placed.split("-").map(Number);
      expect(
        state?.shots.find(
          (s) => s.end_number === end && s.shot_number === shot,
        ),
      ).toMatchObject({ x: expect.any(Number), y: expect.any(Number) });
    }
  });

  it.each<[string, InputOperation[]]>([
    ["点数を書く", ["9"]],
    ["戻す", ["9", "undo"]],
    ["進む", ["9", "undo", "redo"]],
    ["クリアする", ["9", "clear"]],
  ])("%sと、指す行へ追従する", async (_label, operations) => {
    // Given
    const { user } = await openCreated();
    await perform(user, operations.slice(0, -1));
    const scrollBy = vi.mocked(Element.prototype.scrollBy);
    scrollBy.mockClear();

    // When
    await perform(user, operations.slice(-1));

    // Then
    expect(scrollBy).toHaveBeenCalled();
  });

  it("移った先が他の射手の矢なら、選択欄にその射手を出して矢の射手のまま直し、その先の空のマスには選んでいた射手で書く", async () => {
    // Given
    // マス1-1-1は射手2、1-1-2は射手3の矢で、射手2を選んでマス1-1-1を指す。
    const { user } = await openCreated();
    await perform(user, ["shooter:2", "9", "shooter:3", "8", "cell:1-1-1"]);

    // When
    await perform(user, ["7"]);
    const selected = screen.getByRole("combobox", {
      name: t("shooterSelectLabel"),
    }).textContent;
    await perform(user, ["5", "6"]);

    // Then
    expect(selected).toContain(t("shooterLabel", { number: "3" }));
    expect(["1-1-1", "1-1-2", "1-1-3"].map(cellText)).toEqual([
      "72",
      "53",
      "62",
    ]);
  });

  it("自分に射手の番号があるラウンドでは、選んでいなくても、その番号の射手を選択している", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [OTHER_USER, USER],
    });
    const { user } = await openServer(round);

    // When
    await perform(user, ["9"]);

    // Then
    expect(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    ).toHaveTextContent(t("shooterLabel", { number: "2" }));
  });
});

describe("射手の選択欄", () => {
  async function recordWithShooter2() {
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));
    const onlyOne = screen.getByTestId("shot-cell-1-1-1").textContent;
    await user.click(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    );
    await user.click(
      await screen.findByRole("option", {
        name: t("shooterLabel", { number: "2" }),
      }),
    );
    await user.click(screen.getByTestId("score-button-8"));
    return { onlyOne };
  }

  it("選んだ射手で記録する", async () => {
    // Given

    // When
    await recordWithShooter2();

    // Then
    expect(screen.getByTestId("shot-cell-1-1-2")).toHaveTextContent("82");
  });

  it("射手が2種類以上になると、記録済みのマスに射手の番号を添える", async () => {
    // Given

    // When
    const { onlyOne } = await recordWithShooter2();

    // Then
    expect(onlyOne).toBe("9");
    expect(screen.getByTestId("shot-cell-1-1-1")).toHaveTextContent("91");
  });

  it("「射手管理」は、所有者のダイアログを開く", async () => {
    // Given
    const { user } = await openCreated();

    // When
    await user.click(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    );
    await user.click(
      await screen.findByRole("option", { name: t("shooterManage") }),
    );

    // Then
    expect(
      await screen.findByTestId("round-members-dialog"),
    ).toBeInTheDocument();
  });
});

describe("距離の編集", () => {
  it("構成を変えて保存すると表示を変え、その距離の書き込みを戻す・進むの列から捨てる", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));

    // When
    await user.click(screen.getByTestId("distance-config-toggle-1"));
    const ends = await screen.findByTestId("distance-config-total-ends-1");
    await user.clear(ends);
    await user.type(ends, "3");
    await user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(screen.getByTestId("end-row-1-3")).toBeInTheDocument();
    expect(screen.queryByTestId("end-row-1-4")).not.toBeInTheDocument();
    expect(screen.getByTestId("score-button-undo")).toBeDisabled();
  });

  it("戻した書き込みも、構成を変えて保存すると、進むの列から捨てる", async () => {
    // Given
    const { user } = await openCreated();
    await perform(user, ["9", "undo"]);

    // When
    await user.click(screen.getByTestId("distance-config-toggle-1"));
    const ends = await screen.findByTestId("distance-config-total-ends-1");
    await user.clear(ends);
    await user.type(ends, "3");
    await user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(screen.getByTestId("end-row-1-3")).toBeInTheDocument();
    expect(screen.getByTestId("score-button-redo")).toBeDisabled();
  });

  it("未入力の項目は誤りを示して保存しない", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("distance-config-toggle-1"));

    // When
    await user.clear(await screen.findByTestId("distance-config-distance-1"));
    await user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(
      screen.getByText(t("distanceConfigError.required")),
    ).toBeInTheDocument();
    expect(screen.getByTestId("distance-config-save-1")).toBeInTheDocument();
  });

  async function saveUnfitConfig() {
    const { user } = await openCreated();
    await user.click(screen.getByTestId("shot-cell-1-6-6"));
    await user.click(screen.getByTestId("score-button-9"));
    await user.click(screen.getByTestId("distance-config-toggle-1"));
    const ends = await screen.findByTestId("distance-config-total-ends-1");
    await user.clear(ends);
    await user.type(ends, "3");
    await user.click(screen.getByTestId("distance-config-save-1"));
  }

  it("記録済みの矢に収まらない構成は、理由を示して保存しない", async () => {
    // Given

    // When
    await saveUnfitConfig();

    // Then
    expect(
      screen.getByTestId("distance-config-shots-unfit-1"),
    ).toHaveTextContent(t("distanceConfigError.shotsUnfit"));
  });

  it("記録済みの矢がある距離は、的を変えられない", async () => {
    // Given

    // When
    await saveUnfitConfig();

    // Then
    expect(screen.getByTestId("target-face-picker-trigger")).toBeDisabled();
    expect(screen.getAllByText(t("distanceLocked")).length).toBeGreaterThan(0);
  });

  it("距離を足すと、足した距離の編集を開く", async () => {
    const { user } = await openCreated();

    await user.click(screen.getByTestId("add-distance-button"));

    expect(
      await screen.findByTestId("distance-config-save-2"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("distance-summary-2")).toBeInTheDocument();
  });

  it("矢のある距離は確認してから削除し、指していたマスを外す", async () => {
    // Given
    const { user } = await openCreated();
    await user.click(screen.getByTestId("score-button-9"));
    await user.click(screen.getByTestId("distance-config-toggle-1"));

    // When
    await user.click(await screen.findByTestId("distance-config-delete-1"));
    await user.click(
      await screen.findByRole("button", { name: shared("confirmDelete") }),
    );

    // Then
    expect(screen.queryByTestId("distance-summary-1")).not.toBeInTheDocument();
    expect(pointed()).toBeUndefined();
  });

  it("矢の無い距離は確認せずに削除する", async () => {
    const { user } = await openCreated();
    await user.click(screen.getByTestId("distance-config-toggle-1"));

    await user.click(await screen.findByTestId("distance-config-delete-1"));

    expect(screen.queryByTestId("distance-summary-1")).not.toBeInTheDocument();
  });
});

describe("編集中に他の端末の変更が届く", () => {
  it("編集中の内容と指すマスは変わらず、保存すると変えていない項目は他の端末の値を保つ", async () => {
    // Given: 距離の編集を開き、エンド数を変えている。
    const round = serverRound({ id: SERVER_ROUND_ID });
    const { user, ledger } = await openServer(round);
    await user.click(screen.getByTestId("shot-cell-1-2-2"));
    await user.click(screen.getByTestId("distance-config-toggle-1"));
    const ends = await screen.findByTestId("distance-config-total-ends-1");
    await user.clear(ends);
    await user.type(ends, "5");

    // When: 他の端末で距離が60mに変わり、取り直す。
    const refreshing = ledger.records.refresh(SERVER_ROUND_ID);
    await ledger.fetch.single.requested();
    await act(async () => {
      ledger.fetch.single.respond(
        fetched({
          ...round,
          distances: [{ ...round.distances[0], distance: 60 }],
        }),
      );
      await refreshing;
    });
    const duringEdit = {
      distance: screen.getByTestId("distance-config-distance-1"),
      ends: screen.getByTestId("distance-config-total-ends-1"),
      pointer: pointed(),
    };
    await user.click(screen.getByTestId("distance-config-save-1"));

    // Then
    expect(duringEdit.distance).toHaveValue(70);
    expect(duringEdit.ends).toHaveValue(5);
    expect(duringEdit.pointer).toBe("shot-cell-1-2-2");
    const view = ledger.records.round(SERVER_ROUND_ID);
    expect(view.kind === "shown" && view.state.distances[0]).toMatchObject({
      distance: 60,
      total_ends: 5,
    });
    expect(pointed()).toBe("shot-cell-1-2-2");
  });
});

describe("ラウンドの設定と名前", () => {
  it("距離の無い入力中のラウンドは設定の編集を最初から開き、保存すると要約を変える", async () => {
    // Given
    const { user } = await renderScorecard({
      prepare: (ledger) =>
        ledger.records.create({ preset: null, roundDate: "2026-12-10" }),
    });

    // When
    const date = await screen.findByTestId("round-config-date");
    await user.clear(date);
    await user.type(date, "2026-12-01");
    await user.click(screen.getByTestId("round-config-save"));

    // Then
    expect(screen.getByTestId("round-config-summary")).toHaveTextContent(
      "2026-12-01",
    );
    expect(screen.queryByTestId("round-config-date")).not.toBeInTheDocument();
  });

  it("実施日が空なら誤りを示して保存しない", async () => {
    const { user } = await openCreated();
    await user.click(screen.getByTestId("round-config-summary"));

    await user.clear(await screen.findByTestId("round-config-date"));
    await user.click(screen.getByTestId("round-config-save"));

    expect(
      screen.getByText(t("roundConfigError.required")),
    ).toBeInTheDocument();
  });

  it.each([
    ["新しい名前", "新しい名前"],
    ["空", ""],
  ])(
    "名前の欄で%sを保存すると、端末の記録に反映し、要約には名前があるときだけ名前を出す",
    async (_label, name) => {
      // Given
      const { user, records } = await renderScorecard({
        prepare: (ledger) => {
          const roundId = createRound(ledger);
          ledger.records.changeConfig(roundId, { name: "前の名前" });
        },
      });
      const summary = await screen.findByTestId("round-config-summary");
      await user.click(summary);
      const input = within(await screen.findByRole("dialog")).getByRole(
        "textbox",
        { name: t("roundName") },
      );
      await user.clear(input);
      if (name !== "") await user.type(input, name);

      // When
      await user.click(screen.getByTestId("round-config-save"));

      // Then
      expect(summary).not.toHaveTextContent("前の名前");
      expect(summary).not.toHaveTextContent(t("roundName"));
      expect(summary.textContent).toContain(name);
      const view = records.round(CREATED_ROUND_ID);
      expect(view.kind === "shown" && view.state.roundConfig.name).toBe(name);
    },
  );

  it("名前の欄は50文字まで入力できる", async () => {
    // Given
    const { user } = await openCreated();

    // When
    await user.click(screen.getByTestId("round-config-summary"));

    // Then
    expect(
      within(await screen.findByRole("dialog")).getByRole("textbox", {
        name: t("roundName"),
      }),
    ).toHaveAttribute("maxlength", "50");
  });
});

describe("招待と射手管理の入口", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function openMenu(
    user: Awaited<ReturnType<typeof openCreated>>["user"],
  ) {
    await user.click(screen.getByTestId("round-menu-trigger"));
    return (await screen.findAllByRole("menuitem")).map(
      (item) => item.textContent,
    );
  }

  const inviteButton = () =>
    screen.queryByRole("button", { name: t("invite") });

  it.each([
    [33, false],
    [34, true],
  ])(
    "常に出す操作の後に%ipx残ると、招待をアイコンか「…」の項目のどちらかに出し、「射手管理」は「…」に区切り線の上で出す",
    async (rest, icon) => {
      // Given
      const notify = fakeHeaderWidth(rest);
      const { user } = await openCreated();

      // When
      notify();

      // Then
      expect(inviteButton() !== null).toBe(icon);
      expect(
        screen.queryByRole("button", { name: t("shooterManage") }),
      ).toBeNull();
      expect(await openMenu(user)).toEqual([
        ...(icon ? [] : [t("inviteMenuItem")]),
        t("shooterManage"),
        t("roundDelete"),
      ]);
      expect(screen.getByRole("separator")).toBeInTheDocument();
    },
  );

  it.each([
    ["アイコン", 34],
    ["「…」の項目", 0],
  ])(
    "%sの招待を押すと招待のダイアログを開き、幅が変わっても開いたままにする",
    async (_label, rest) => {
      // Given
      const notify = fakeHeaderWidth(rest);
      const { user } = await openCreated();
      notify();
      if (!inviteButton()) await openMenu(user);

      // When
      await user.click(screen.getByTestId("round-invite-trigger"));
      await screen.findByRole("dialog", { name: t("invite") });
      notify(rest === 0 ? 34 : 0);

      // Then
      expect(
        screen.getByRole("dialog", { name: t("invite") }),
      ).toBeInTheDocument();
    },
  );

  it("「…」の「射手管理」は、射手管理のダイアログを開く", async () => {
    // Given
    const { user } = await openCreated();
    await openMenu(user);

    // When
    await user.click(
      screen.getByRole("menuitem", { name: t("shooterManage") }),
    );

    // Then
    expect(
      await screen.findByTestId("round-members-dialog"),
    ).toBeInTheDocument();
  });

  it("ほかに所有者がいるラウンドの「…」の最後は、ラウンドから抜ける操作である", async () => {
    // Given
    const { user } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, owners: [USER, OTHER_USER] }),
    );

    // When
    await openMenu(user);

    // Then
    expect(screen.getAllByRole("menuitem").at(-1)).toHaveAttribute(
      "data-testid",
      "round-leave",
    );
  });
});

describe("参加の直後の射手管理", () => {
  const mark = "?assign=1";
  const marked = roundPathOf(SERVER_ROUND_ID, mark);
  const plain = roundPathOf(SERVER_ROUND_ID);

  // 自分の射手の番号が`own`のラウンドを、印を付けて開き、取得の応答を待つ前の状態で返す。
  // 書き直しは、実際のブラウザと同じく、URLを書き換える。
  async function openMarked() {
    const view = await renderScorecard({ path: marked });
    view.navigation.rewrite.mockImplementation((path: string) => {
      window.history.replaceState(null, "", path);
    });
    await view.ledger.fetch.single.requested();
    return view;
  }

  function joined(own: number | null) {
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [OTHER_USER, USER],
    });
    return {
      ...round,
      owners: round.owners.map((owner) =>
        owner.user_id === USER ? { ...owner, shooter_number: own } : owner,
      ),
    };
  }

  async function respond(
    view: Awaited<ReturnType<typeof openMarked>>,
    result: Parameters<typeof view.ledger.fetch.single.respond>[0],
  ) {
    await act(async () => {
      view.ledger.fetch.single.respond(result);
    });
  }

  it("自分に射手の番号が無ければ、射手管理のダイアログを開き、印の無いURLに書き直す", async () => {
    // Given
    const view = await openMarked();

    // When
    await respond(view, fetched(joined(null)));

    // Then
    expect(
      await screen.findByTestId("round-members-dialog"),
    ).toBeInTheDocument();
    expect(view.navigation.rewrite).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it("自分に射手の番号があれば、ダイアログを開かず、印の無いURLに書き直す", async () => {
    // Given
    const view = await openMarked();

    // When
    await respond(view, fetched(joined(2)));

    // Then
    await screen.findByTestId("shot-cell-1-1-1");
    expect(screen.queryByTestId("round-members-dialog")).toBeNull();
    expect(view.navigation.rewrite).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it("ダイアログを閉じると、番号を送らず、開き直さない", async () => {
    // Given
    const view = await openMarked();
    await respond(view, fetched(joined(null)));
    await screen.findByTestId("round-members-dialog");

    // When
    await view.user.keyboard("{Escape}");
    view.navigate(plain);

    // Then
    await waitFor(() =>
      expect(screen.queryByTestId("round-members-dialog")).toBeNull(),
    );
    expect(view.membership.setNumber).not.toHaveBeenCalled();
    expect(view.navigation.rewrite).toHaveBeenCalledTimes(1);
  });

  it("ラウンドを取得できない間は判定せず、後で取得できたときに判定する", async () => {
    // Given
    const view = await openMarked();
    await respond(view, { status: "error" } as never);
    expect(screen.queryByTestId("round-members-dialog")).toBeNull();
    expect(view.navigation.rewrite).not.toHaveBeenCalled();

    // When
    const refreshing = view.records.refresh(SERVER_ROUND_ID);
    await view.ledger.fetch.single.requested();
    await respond(view, fetched(joined(null)));
    await act(() => refreshing);

    // Then
    expect(
      await screen.findByTestId("round-members-dialog"),
    ).toBeInTheDocument();
    expect(view.navigation.rewrite).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it("表示した内容の所有者に自分がいない間は判定せず、取得で自分が現れたときに判定する", async () => {
    // Given
    const view = await openMarked();
    await respond(
      view,
      fetched(serverRound({ id: SERVER_ROUND_ID, owners: [OTHER_USER] })),
    );
    await screen.findByTestId("shot-cell-1-1-1");
    expect(screen.queryByTestId("round-members-dialog")).toBeNull();
    expect(view.navigation.rewrite).not.toHaveBeenCalled();

    // When
    const refreshing = view.records.refresh(SERVER_ROUND_ID);
    await view.ledger.fetch.single.requested();
    await respond(view, fetched(joined(null)));
    await act(() => refreshing);

    // Then
    expect(
      await screen.findByTestId("round-members-dialog"),
    ).toBeInTheDocument();
    expect(view.navigation.rewrite).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it("印が無ければ、自分に番号が無くてもダイアログを開かない", async () => {
    // Given
    const view = await renderScorecard({ path: plain });
    await view.ledger.fetch.single.requested();

    // When
    await act(async () => {
      view.ledger.fetch.single.respond(fetched(joined(null)));
    });

    // Then
    await screen.findByTestId("shot-cell-1-1-1");
    expect(screen.queryByTestId("round-members-dialog")).toBeNull();
    expect(view.navigation.rewrite).not.toHaveBeenCalled();
  });
});

describe("完了・削除・外れる", () => {
  it("未入力のマスがあれば確認してから完了にし、一覧へ移る", async () => {
    // Given
    const { user, navigation, records } = await openCreated();

    // When
    await user.click(screen.getByTestId("complete-round-button"));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: t("completeRoundConfirm") }),
    );

    // Then
    expect(dialog).toHaveTextContent(t("completionConfirmation.unfilledCells"));
    expect(navigation.go).toHaveBeenCalledWith(ROUNDS_PATH);
    const view = records.round(CREATED_ROUND_ID);
    expect(view.kind === "shown" && view.state.status).toBe("completed");
  });

  it("全てのマスが埋まっていれば確認せずに完了にし、完了の帯を消してホームへ移る", async () => {
    // Given
    const shots = Array.from({ length: 36 }, (_, i) => ({
      end_number: Math.floor(i / 6) + 1,
      shot_number: (i % 6) + 1,
      score_str: "9",
      score_int: 9,
      shooter_number: 1,
    }));
    const { user, navigation } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, shots }),
    );

    // When
    await user.click(screen.getByTestId("complete-round-button"));

    // Then
    expect(navigation.go).toHaveBeenCalledWith(ROUNDS_PATH);
    expect(
      screen.queryByTestId("complete-round-button"),
    ).not.toBeInTheDocument();
  });

  it("距離が無いラウンドは、記録が無い旨を確認してから完了にする", async () => {
    // Given
    const { user, records } = await openCreated();
    await user.click(screen.getByTestId("distance-config-toggle-1"));
    await user.click(await screen.findByTestId("distance-config-delete-1"));

    // When
    await user.click(screen.getByTestId("complete-round-button"));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: t("completeRoundConfirm") }),
    );

    // Then
    expect(dialog).toHaveTextContent(t("completionConfirmation.noRecords"));
    const view = records.round(CREATED_ROUND_ID);
    expect(view.kind === "shown" && view.state.status).toBe("completed");
  });

  it("完了のラウンドを開くと、完了の帯を出さず、何も指さない", async () => {
    await openServer(serverRound({ id: SERVER_ROUND_ID, status: "completed" }));

    expect(
      screen.queryByTestId("complete-round-button"),
    ).not.toBeInTheDocument();
    expect(pointed()).toBeUndefined();
  });

  it.each([
    ["ホーム", "", ROUNDS_PATH],
    ["チーム", "?from=%2Fteams%2Ft1", "/teams/t1"],
  ])(
    "%sから開いた自分だけのラウンドを削除すると、遷移元へ置き換えて移る",
    async (_label, search, expected) => {
      // Given
      const { user, navigation, records } = await openCreated({ search });

      // When
      await user.click(screen.getByTestId("round-menu-trigger"));
      await user.click(await screen.findByTestId("round-delete"));
      await user.click(
        await screen.findByRole("button", { name: shared("confirmDelete") }),
      );

      // Then
      expect(navigation.replace).toHaveBeenCalledWith(expected);
      expect(records.round(CREATED_ROUND_ID).kind).toBe("gone");
    },
  );

  it("記録を複製せずにほかに所有者がいるラウンドから外れると、遷移元へ置き換えて移る", async () => {
    // Given
    const { user, navigation, membership } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, owners: [USER, OTHER_USER] }),
    );
    await user.click(screen.getByTestId("round-menu-trigger"));
    await user.click(await screen.findByTestId("round-leave"));
    await user.click(
      await screen.findByRole("checkbox", {
        name: t("membersLeaveKeepCopy"),
      }),
    );

    // When
    await user.click(
      screen.getByRole("button", { name: t("membersLeaveSubmit") }),
    );

    // Then
    expect(membership.leave).toHaveBeenCalledWith(
      SERVER_ROUND_ID,
      false,
      expect.any(Function),
    );
    expect(navigation.replace).toHaveBeenCalledWith(ROUNDS_PATH);
  });

  it("チームの詳細から開いた共有ラウンドから記録を複製して外れると、遷移元を引き継いで新しいラウンドの詳細へ置き換えて移る", async () => {
    // Given
    const { user, navigation } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, owners: [USER, OTHER_USER] }),
      "?from=%2Fteams%2Ft1",
    );
    await user.click(screen.getByTestId("round-menu-trigger"));
    await user.click(await screen.findByTestId("round-leave"));

    // When
    await user.click(
      await screen.findByRole("button", { name: t("membersLeaveSubmit") }),
    );

    // Then
    expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(
      "/rounds/round-new?from=%2Fteams%2Ft1",
    );
  });

  describe("外れる応答を待つ間の別の操作", () => {
    // ホームから開いた詳細の戻り先はホームで、新しいラウンドの詳細へも引き継ぐ。
    const leftFromHome = "/rounds/round-new?from=%2Frounds";

    // 記録を複製して外れる操作を送り、応答を待つ。`reply`で応答を返す。
    async function leaving() {
      const view = await openServer(
        serverRound({ id: SERVER_ROUND_ID, owners: [USER, OTHER_USER] }),
      );
      const response = Promise.withResolvers<void>();
      view.membership.leave.mockImplementation(
        async (_roundId, _keep, onLeft) => {
          await response.promise;
          await onLeft("round-new");
          return { status: "ok", data: { applied: true } };
        },
      );
      await view.user.click(screen.getByTestId("round-menu-trigger"));
      await view.user.click(await screen.findByTestId("round-leave"));
      await view.user.click(
        await screen.findByRole("button", { name: t("membersLeaveSubmit") }),
      );
      return {
        ...view,
        reply: () => act(async () => response.resolve()),
      };
    }

    it("別の操作があっても、そのラウンドの詳細に居れば、外れた後に移る", async () => {
      // Given
      const { navigation, reply } = await leaving();
      navigation.begin();

      // When
      await reply();

      // Then
      expect(navigation.replace).toHaveBeenCalledExactlyOnceWith(leftFromHome);
    });

    it("外れた時点で別の画面へ移っていれば、移さない", async () => {
      // Given
      const { navigation, reply } = await leaving();
      window.history.replaceState(null, "", ROUNDS_HISTORY_PATH);

      // When
      await reply();

      // Then
      expect(navigation.replace).not.toHaveBeenCalled();
      expect(navigation.go).not.toHaveBeenCalled();
    });

    it("外れた後の移動がやめられても、そのラウンドの詳細に居れば、移り直す", async () => {
      // Given
      const { navigation, reply } = await leaving();
      navigation.replace.mockResolvedValueOnce(false);

      // When
      await reply();

      // Then
      expect(navigation.replace.mock.calls).toEqual([
        [leftFromHome],
        [leftFromHome],
      ]);
    });
  });
});

describe("読むだけのラウンド", () => {
  it("ラウンドを変える操作・テンキー・完了の帯を出さず、所有者の名前を出す", async () => {
    // Given
    const round = serverRound({ id: SERVER_ROUND_ID, owners: [OTHER_USER] });
    round.owners[0].users = { name: "他の射手" };

    // When
    await openServer(round);

    // Then
    expect(screen.getByTestId("shot-cell-1-1-1")).toBeDisabled();
    expect(pointed()).toBeUndefined();
    expect(screen.queryByTestId("round-menu-trigger")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: t("invite") }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("add-distance-button")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("complete-round-button"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("round-config-summary")).toHaveTextContent(
      "サーバーの名前",
    );
    expect(screen.getByText("他の射手")).toBeInTheDocument();
    expect(screen.getByTestId("save-as-preset-trigger")).toBeInTheDocument();
  });

  it("名前が空なら、名前の行も名前が無いことの表示も出さない", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      name: "",
      owners: [OTHER_USER],
    });

    // When
    await openServer(round);

    // Then
    expect(screen.queryByText(t("roundName"))).not.toBeInTheDocument();
  });
});
