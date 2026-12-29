// 詳細の記録と分析の切り替えと、得点分布と得点推移の表示を、記録の持ち主の実物の上で確かめる。
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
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
import type { DistanceChanges, ShotCell } from "../rules";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
  SERVER_ROUND_ID,
} from "./scorecard-render-test-helpers";

type Records = Awaited<ReturnType<typeof renderScorecard>>["records"];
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
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

function distancesOf(records: Records) {
  const view = records.round(CREATED_ROUND_ID);
  return view.kind === "shown" ? view.state.distances : [];
}

// 距離(1始まり)のマス。
function cellOf(records: Records, distance: number, shot: number): ShotCell {
  return {
    distanceId: distancesOf(records)[distance - 1].id,
    endNumber: 1,
    shotNumber: shot,
  };
}

function write(
  records: Records,
  cell: ShotCell,
  score: string,
  shooterNumber = 1,
) {
  records.setShot(CREATED_ROUND_ID, cell, {
    scoreStr: score,
    scoreInt: score === "X" ? 10 : score === "M" ? 0 : Number(score),
    shooterNumber,
    x: null,
    y: null,
  });
}

// 距離ごとに、変える内容(無ければ最初の距離のコピー)と、1エンド目の点数を指定して、作成したラウンドを開く。
async function openWith(
  distances: { changes?: DistanceChanges; scores?: string[] }[],
) {
  return renderScorecard({
    prepare: (ledger) => {
      const roundId = createRound(ledger);
      distances.forEach(({ changes }, index) => {
        if (index > 0) ledger.records.addDistance(roundId);
        const { id } = distancesOf(ledger.records)[index];
        if (changes) ledger.records.changeDistance(roundId, id, changes);
      });
      distances.forEach(({ scores = [] }, index) => {
        scores.forEach((score, shot) => {
          write(
            ledger.records,
            cellOf(ledger.records, index + 1, shot + 1),
            score,
          );
        });
      });
    },
  });
}

async function openServer(round: ServerRound) {
  const view = await renderScorecard({ path: roundPathOf(round.id) });
  await view.ledger.fetch.single.requested();
  await act(async () => {
    view.ledger.fetch.single.respond(fetched(round));
  });
  await screen.findByTestId("shot-cell-1-1-1");
  return view;
}

type User = Awaited<ReturnType<typeof renderScorecard>>["user"];

async function choose(user: User, name: string) {
  await user.click(await screen.findByRole("radio", { name }));
}

const toAnalysis = (user: User) => choose(user, t("detailViewOption.analysis"));
const toRecord = (user: User) => choose(user, t("detailViewOption.record"));

const filterToggle = () =>
  screen.getByRole("button", { name: t("analysisFilterTitle") });

// 分析を表示して、分析条件の領域を開く。
async function toFilter(user: User) {
  await toAnalysis(user);
  await user.click(filterToggle());
}

const distanceButton = (number: number) =>
  screen.getByTestId(`analysis-distance-${number}`);

async function pressDistance(user: User, number: number) {
  await user.click(distanceButton(number));
}

// 押されている距離の番号。
const chosenDistances = () =>
  screen
    .getAllByTestId(/^analysis-distance-\d+$/)
    .flatMap((button, index) =>
      button.getAttribute("aria-pressed") === "true" ? [index + 1] : [],
    );

type NumberCondition = "analysisShotNumber" | "analysisEnd";

const filter = (name: NumberCondition) =>
  within(screen.getByRole("group", { name: t(name) }));

async function pick(user: User, name: NumberCondition, option: string) {
  await user.click(filter(name).getByRole("button", { name: option }));
}

const pressedNumbers = (name: NumberCondition) =>
  filter(name)
    .getAllByRole("button", { pressed: true })
    .map((button) => button.textContent);

// 射数の表示。数える矢が0本なら「-」である。
const arrows = (count: number) => `${t("analysisArrowCount")}${count || "-"}`;

const total = () => screen.getByTestId("analysis-total");

const row = (score: string) => screen.getByTestId(`analysis-row-${score}`);

// 点数の列の、棒の上の値。0本の列は値を持たない。
const barLabel = (score: string) =>
  row(score).textContent?.slice(0, -score.length);

const barHeight = (score: string) =>
  row(score).querySelector<HTMLElement>("[aria-hidden]")?.style.height;

const statistics = () =>
  ["total", "average", "deviation"].map(
    (id) => screen.getByTestId(`analysis-${id}`).textContent,
  );

const statisticsOf = (count: number, average: string, deviation: string) => [
  arrows(count),
  `${t("scoreAverage")}${average}`,
  `${t("analysisDeviation")}${deviation}`,
];

// 122cmの的の、得点分布の列(点数の低い順)。
const COLUMNS = ["M", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "X"];

const columns = () =>
  screen
    .getAllByTestId(/^analysis-row-/)
    .map((column) => column.dataset.testid?.replace("analysis-row-", ""));

const region = (heading: "analysisChartHeading" | "analysisTrendHeading") =>
  within(screen.getByRole("region", { name: t(heading) }));

const distribution = () => region("analysisChartHeading");

const trend = () => region("analysisTrendHeading");

// 得点推移の横軸のエンド。
const trendItems = () => trend().queryAllByTestId(/^analysis-trend-\d+-\d+$/);

// 横軸の各エンドの「距離の番号-エンド」と、点の読み上げの文(点が無ければnull)。
const trendPoints = () =>
  trendItems().map((item) => [
    item.dataset.testid?.replace("analysis-trend-", ""),
    item.querySelector(".sr-only")?.textContent ?? null,
  ]);

// 期待する横軸と値。キーは「距離の番号-エンド」。
const pointsOf = (values: [string, string | null][]) =>
  values.map(([key, value]) => {
    const [distance, end] = key.split("-");
    return [
      key,
      value === null ? null : t("analysisTrendPoint", { distance, end, value }),
    ];
  });

// 1つの距離の、1エンド目から6エンド目までの値。
const sixEnds = (
  distance: number,
  ...values: string[]
): [string, string | null][] =>
  Array.from({ length: 6 }, (_, index) => [
    `${distance}-${index + 1}`,
    values[index] || null,
  ]);

// 得点推移の下の、最高、最低、標準偏差。
const trendStats = () =>
  ["max", "min", "deviation"].map(
    (id) => trend().getByTestId(`analysis-trend-${id}`).textContent,
  );

const trendStatsOf = (max: string, min: string, deviation: string) => [
  `${t("analysisMax")}${max}`,
  `${t("analysisMin")}${min}`,
  `${t("analysisDeviation")}${deviation}`,
];

const trendLines = () =>
  screen
    .getByRole("region", { name: t("analysisTrendHeading") })
    .querySelectorAll("line");

// 数える矢が無いときの得点分布。列は残し、棒を置かず、理由を示す。
function expectEmptyDistribution(reason: string) {
  expect(distribution().getByText(reason)).toBeInTheDocument();
  expect(columns()).toEqual(COLUMNS);
  for (const score of COLUMNS) expect(barLabel(score)).toBe("");
  expect(statistics()).toEqual(statisticsOf(0, "-", "-"));
}

// 数える矢が無いときの得点推移。横軸は`axis`のまま、点を置かず、理由を示す。
function expectEmptyTrend(reason: string, axis: [string, string | null][]) {
  expect(trend().getByText(reason)).toBeInTheDocument();
  expect(trendPoints()).toEqual(pointsOf(axis));
  expect(trendStats()).toEqual(trendStatsOf("-", "-", "-"));
}

function pointed() {
  return document
    .querySelector('[data-ring="cell"]')
    ?.getAttribute("data-testid");
}

function keypadIsOpen() {
  return screen.getByTestId("bottom-frame").style.minHeight !== "0px";
}

describe("記録と分析の切り替え", () => {
  it.each([
    ["入力中", "in_progress" as const],
    ["完了", "completed" as const],
  ])("%sのラウンドは「記録」で開く", async (_label, status) => {
    // Given

    // When
    await openServer(serverRound({ id: SERVER_ROUND_ID, status }));

    // Then
    expect(
      screen.getByRole("radio", { name: t("detailViewOption.record") }),
    ).toBeChecked();
    expect(screen.queryByTestId("analysis-distribution")).toBeNull();
  });

  it("分析の間は、点数を書く操作と完了にする操作を出さない", async () => {
    // Given
    const { user } = await openWith([{}]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.queryByTestId("score-button-9")).not.toBeVisible();
    expect(screen.getByTestId("complete-round-button")).not.toBeVisible();
  });

  it("「プリセット」は記録だけに出し、分析では分析条件を開くボタンを出す", async () => {
    // Given
    const { user } = await openWith([{}]);
    expect(screen.getByTestId("save-as-preset-trigger")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: t("analysisFilterTitle") }),
    ).toBeNull();

    // When
    await toAnalysis(user);

    // Then
    expect(screen.queryByTestId("save-as-preset-trigger")).toBeNull();
    expect(filterToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("分析を見て記録へ戻ると、指すマス・テンキー・戻せる内容・記録する射手がそのままである", async () => {
    // Given
    const { user } = await openWith([{}]);
    await user.click(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    );
    await user.click(
      await screen.findByRole("option", {
        name: t("shooterLabel", { number: "2" }),
      }),
    );
    await user.click(screen.getByTestId("score-button-9"));
    await toAnalysis(user);

    // When
    await toRecord(user);

    // Then
    expect(pointed()).toBe("shot-cell-1-1-2");
    expect(keypadIsOpen()).toBe(true);
    expect(
      screen.getByRole("combobox", { name: t("shooterSelectLabel") }),
    ).toHaveTextContent(t("shooterLabel", { number: "2" }));
    expect(screen.getByTestId("score-button-undo")).toBeEnabled();
  });

  it("テンキーを閉じて分析を見ると、戻った後も閉じたままである", async () => {
    // Given
    const { user } = await openWith([{}]);
    await user.click(screen.getByTestId("keypad-toggle"));
    await toAnalysis(user);

    // When
    await toRecord(user);

    // Then
    expect(pointed()).toBeUndefined();
    expect(keypadIsOpen()).toBe(false);
  });

  it("距離の無いラウンドは分析で距離が無いことを示して条件のボタンを出さず、記録へ戻っても閉じた設定のダイアログは開かない", async () => {
    // Given
    const { user } = await renderScorecard({
      prepare: (ledger) =>
        ledger.records.create({ preset: null, roundDate: "2026-12-10" }),
    });
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await toAnalysis(user);
    expect(screen.getByText(t("analysisNoDistances"))).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: t("analysisFilterTitle") }),
    ).toBeNull();

    // When
    await toRecord(user);

    // Then
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("所有者でない人も分布を見られ、所有者の名前は出たままである", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [OTHER_USER],
      shots: [
        {
          end_number: 1,
          shot_number: 1,
          shooter_number: 1,
          score_str: "9",
          score_int: 9,
        },
      ],
    });
    round.owners[0].users = { name: "他の射手" };
    const { user } = await openServer(round);

    // When
    await toAnalysis(user);

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(screen.getByText("他の射手")).toBeVisible();
  });

  it("近射には切り替えが無い", async () => {
    // Given
    const round: ServerRound = {
      ...serverRound({ id: SERVER_ROUND_ID }),
      mode: "blank_bale",
      arrow_count: 0,
      distances: [],
    };
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();

    // When
    await act(async () => {
      ledger.fetch.single.respond(fetched(round));
    });

    // Then
    expect(
      await screen.findByTestId("complete-round-button"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("ラウンドの内容を表示していない間と、見つからないときは、切り替えが無い", async () => {
    // Given
    const { ledger } = await renderScorecard({
      path: roundPathOf(SERVER_ROUND_ID),
    });
    await ledger.fetch.single.requested();
    expect(screen.queryByRole("radio")).toBeNull();

    // When
    await act(async () => {
      ledger.fetch.single.respond(fetched(null));
    });

    // Then
    expect(await screen.findByText(t("detailNotFound"))).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("得点分布", () => {
  it("はじめは先頭の距離を、点数の低い順の全ての列と、棒の上の本数と、最大の本数に合わせた棒の高さで表示する", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9", "9", "X"] },
      { changes: { distance: 50 }, scores: ["8"] },
    ]);

    // When
    await toAnalysis(user);

    // Then
    expect(
      screen.getByRole("radio", { name: t("analysisMeasure.count") }),
    ).toBeChecked();
    expect(screen.getAllByTestId("analysis-distribution")).toHaveLength(1);
    expect(columns()).toEqual(COLUMNS);
    expect(barLabel("9")).toBe("2");
    expect(barLabel("X")).toBe("1");
    expect(barLabel("10")).toBe("");
    expect(barHeight("9")).toBe("100%");
    expect(barHeight("X")).toBe("50%");
    expect(total()).toHaveTextContent(arrows(3));
    expect(
      screen.getByRole("heading", { name: t("analysisChartHeading") }),
    ).toBeInTheDocument();
  });

  it("「割合」を選ぶと、棒の上の値が、四捨五入した割合の数字になる", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9", "9", "X"] }]);
    await toAnalysis(user);

    // When
    await choose(user, t("analysisMeasure.percent"));

    // Then
    expect(barLabel("9")).toBe("67");
    expect(barLabel("X")).toBe("33");
  });

  // 122cmの的の列は、M・1〜10・Xの12列である。
  it.each([
    ["8と9", ["8", "9"], "8.50"],
    ["XとX(10点)", ["X", "X"], "10.0"],
    ["MとM(0点)", ["M", "M"], "0.00"],
  ])("%sの平均点を下に表示する", async (_label, scores, average) => {
    // Given
    const { user } = await openWith([{ scores }]);

    // When
    await toAnalysis(user);

    // Then
    expect(screen.getByTestId("analysis-average")).toHaveTextContent(
      `${t("scoreAverage")}${average}`,
    );
  });

  it("記録で書いた点数は、分析に切り替えるとすぐ数える", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);
    await toAnalysis(user);
    await toRecord(user);
    await user.click(screen.getByTestId("score-button-8"));

    // When
    await toAnalysis(user);

    // Then
    expect(total()).toHaveTextContent(arrows(2));
    expect(barLabel("8")).toBe("1");
  });
});

describe("分析条件の領域", () => {
  it("はじめは閉じていて、ヘッダーのボタンで開閉し、Escでは閉じない", async () => {
    // Given
    const { user } = await openWith([{}]);
    await toAnalysis(user);
    const region = () =>
      screen.queryByRole("region", { name: t("analysisFilterTitle") });
    expect(region()).toBeNull();

    // When
    await user.click(filterToggle());
    await user.keyboard("{Escape}");

    // Then
    expect(region()).toBeInTheDocument();
    expect(filterToggle()).toHaveAttribute("aria-expanded", "true");
    await user.click(filterToggle());
    expect(region()).toBeNull();
  });

  it("開閉と選んだ条件は、記録と分析を切り替えても保つ", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);
    await toFilter(user);
    await pick(user, "analysisShotNumber", "2");
    await toRecord(user);

    // When
    await toAnalysis(user);

    // Then
    expect(filterToggle()).toHaveAttribute("aria-expanded", "true");
    expect(pressedNumbers("analysisShotNumber")).toEqual(["2"]);
  });
});

describe("対象の距離", () => {
  // 1・3距離目は70mで同じ条件、2距離目は50mである。
  async function openThree() {
    const view = await openWith([
      { scores: ["9"] },
      { changes: { distance: 50 }, scores: ["8", "8", "8"] },
      { changes: { distance: 70 }, scores: ["7", "7"] },
    ]);
    await toFilter(view.user);
    return view;
  }

  it("はじめは先頭の距離だけを選び、条件が違う距離は、そのことを支援技術にも伝える", async () => {
    // Given

    // When
    await openThree();

    // Then
    expect(chosenDistances()).toEqual([1]);
    expect(distanceButton(1)).toHaveTextContent(
      t("analysisDistanceOption", { number: "1", distance: "70m" }),
    );
    expect(distanceButton(1)).toHaveAccessibleName(
      expect.stringContaining(t("targetFaceSize", { size: "122" })),
    );
    const other = t("analysisOtherCondition");
    expect(distanceButton(2)).toHaveTextContent(other);
    expect(distanceButton(3)).not.toHaveTextContent(other);
  });

  it("条件が同じ距離は足して矢を合わせ、もう一度押すと外し、最後の1つは外せない", async () => {
    // Given
    const { user } = await openThree();

    // When
    await pressDistance(user, 3);

    // Then
    expect(chosenDistances()).toEqual([1, 3]);
    expect(total()).toHaveTextContent(arrows(3));
    await pressDistance(user, 1);
    expect(chosenDistances()).toEqual([3]);
    await pressDistance(user, 3);
    expect(chosenDistances()).toEqual([3]);
    expect(total()).toHaveTextContent(arrows(2));
  });

  it("条件が違う距離を押すと、その距離だけに切り替わる", async () => {
    // Given
    const { user } = await openThree();
    await pressDistance(user, 3);

    // When
    await pressDistance(user, 2);

    // Then
    expect(chosenDistances()).toEqual([2]);
    expect(total()).toHaveTextContent(arrows(3));
  });

  it("選んでいた距離が削除されると、先頭の距離を選ぶ", async () => {
    // Given
    const { user, records } = await openThree();
    await pressDistance(user, 2);

    // When
    act(() => {
      records.removeDistance(CREATED_ROUND_ID, distancesOf(records)[1].id);
    });

    // Then
    expect(chosenDistances()).toEqual([1]);
    expect(total()).toHaveTextContent(arrows(1));
  });

  it.each([
    ["全て同じなら出す", 6, true],
    ["違うものがあれば出さない", 3, false],
  ])(
    "見出しの射数とエンド数は、選んでいる距離で%s",
    async (_label, arrowsPerEnd, shows) => {
      // Given
      const view = await renderScorecard({
        prepare: (ledger) => {
          const roundId = createRound(ledger);
          ledger.records.addDistance(roundId);
          const [, second] = distancesOf(ledger.records);
          ledger.records.changeDistance(roundId, second.id, {
            config: {
              totalEnds: 6,
              arrowsPerEnd,
              targetFaceId: second.target_face_id,
            },
          });
        },
      });
      await toFilter(view.user);

      // When
      await pressDistance(view.user, 2);

      // Then
      const distribution = screen.getByTestId("analysis-distribution");
      expect(distribution).toHaveTextContent("70m");
      expect(distribution).toHaveTextContent(
        t("targetFaceSize", { size: "122" }),
      );
      const ends = t("distanceEnds", { arrowsPerEnd: "6", totalEnds: "6" });
      expect(within(distribution).queryByText(ends) !== null).toBe(shows);
    },
  );
});

describe("エンドと射順の絞り込み", () => {
  // 1距離目(70m、6射×6エンド)の2エンドに2本ずつ書き、2距離目(50m、3射×4エンド)の1射目に1本書いて、分析の条件を開く。
  async function openFiltered() {
    const view = await renderScorecard({
      prepare: (ledger) => {
        const roundId = createRound(ledger);
        ledger.records.addDistance(roundId);
        const [, second] = distancesOf(ledger.records);
        ledger.records.changeDistance(roundId, second.id, {
          distance: 50,
          config: {
            totalEnds: 4,
            arrowsPerEnd: 3,
            targetFaceId: second.target_face_id,
          },
        });
        const first = cellOf(ledger.records, 1, 1);
        write(ledger.records, first, "X");
        write(ledger.records, { ...first, shotNumber: 2 }, "8");
        write(ledger.records, { ...first, endNumber: 2 }, "9");
        write(ledger.records, { ...first, endNumber: 2, shotNumber: 2 }, "M");
        write(ledger.records, cellOf(ledger.records, 2, 1), "7");
      },
    });
    await toFilter(view.user);
    return view;
  }

  it("はじめはエンドも射順も「全」で、選択肢は対象の距離の構成までである", async () => {
    // Given

    // When
    await openFiltered();

    // Then
    for (const name of ["analysisShotNumber", "analysisEnd"] as const) {
      expect(pressedNumbers(name)).toEqual([t("analysisAll")]);
      expect(filter(name).getAllByRole("button")).toHaveLength(7);
    }
    expect(statistics()).toEqual(statisticsOf(4, "6.75", "3.96"));
  });

  it.each([
    ["射順の1", ["1"], [], statisticsOf(2, "9.50", "0.50")],
    ["エンドの2", [], ["2"], statisticsOf(2, "4.50", "4.50")],
    ["射順の2とエンドの2", ["2"], ["2"], statisticsOf(1, "0.00", "0.00")],
    [
      "射順の1と2とエンドの2",
      ["1", "2"],
      ["2"],
      statisticsOf(2, "4.50", "4.50"),
    ],
    [
      "射順の1とエンドの1と2",
      ["1"],
      ["1", "2"],
      statisticsOf(2, "9.50", "0.50"),
    ],
  ])(
    "%sを選ぶと、当てはまる矢だけで射数・平均・標準偏差を求める",
    async (_label, shotNumbers, endNumbers, expected) => {
      // Given
      const { user } = await openFiltered();

      // When
      for (const n of shotNumbers) await pick(user, "analysisShotNumber", n);
      for (const n of endNumbers) await pick(user, "analysisEnd", n);

      // Then
      expect(statistics()).toEqual(expected);
      expect(barLabel("8")).toBe("");
    },
  );

  it.each([
    ["選んだ番号を全て押して外す", ["1", "2"]],
    ["「全」を押す", [t("analysisAll")]],
  ])("%sと、「全」に戻る", async (_label, presses) => {
    // Given
    const { user } = await openFiltered();
    await pick(user, "analysisShotNumber", "1");
    await pick(user, "analysisShotNumber", "2");

    // When
    for (const name of presses) await pick(user, "analysisShotNumber", name);

    // Then
    expect(pressedNumbers("analysisShotNumber")).toEqual([t("analysisAll")]);
    expect(total()).toHaveTextContent(arrows(4));
  });

  it("当てはまる矢が無ければ、列を残して分析できる記録が無いことを示し、射数と平均と標準偏差を「-」にする", async () => {
    // Given
    const { user } = await openFiltered();

    // When
    await pick(user, "analysisShotNumber", "3");

    // Then
    expectEmptyDistribution(t("analysisNoShots"));
    expectEmptyTrend(t("analysisNoShots"), sixEnds(1));
  });

  it.each<[string, string[], string[], [string, string | null][], string[]]>([
    [
      "絞り込みなし",
      [],
      [],
      sixEnds(1, "18", "9"),
      trendStatsOf("18", "9", "4.50"),
    ],
    ["エンドの2", [], ["2"], [["1-2", "9"]], trendStatsOf("9", "9", "0.00")],
    [
      "射順の1",
      ["1"],
      [],
      sixEnds(1, "10", "9"),
      trendStatsOf("10", "9", "0.50"),
    ],
    [
      "射順の2とエンドの2",
      ["2"],
      ["2"],
      [["1-2", "0"]],
      trendStatsOf("0", "0", "0.00"),
    ],
  ])(
    "%sでは、得点推移の横軸と合計と統計が、当てはまる矢で決まる",
    async (_label, shotNumbers, endNumbers, expected, stats) => {
      // Given
      const { user } = await openFiltered();

      // When
      for (const n of shotNumbers) await pick(user, "analysisShotNumber", n);
      for (const n of endNumbers) await pick(user, "analysisEnd", n);

      // Then
      expect(trendPoints()).toEqual(pointsOf(expected));
      expect(trendStats()).toEqual(stats);
    },
  );

  it("条件が違う距離に切り替えると、得点推移はその距離のエンドと矢になる", async () => {
    // Given
    const { user } = await openFiltered();

    // When
    await pressDistance(user, 2);

    // Then
    expect(trendPoints()).toEqual(
      pointsOf([
        ["2-1", "7"],
        ["2-2", null],
        ["2-3", null],
        ["2-4", null],
      ]),
    );
    expect(trendStats()).toEqual(trendStatsOf("7", "7", "0.00"));
  });

  it("選んだ番号は対象を切り替えても保ち、対象に無い番号は数えない", async () => {
    // Given
    const { user } = await openFiltered();
    await pick(user, "analysisShotNumber", "5");
    await pick(user, "analysisShotNumber", "1");

    // When
    await pressDistance(user, 2);

    // Then
    expect(pressedNumbers("analysisShotNumber")).toEqual(["1"]);
    await pressDistance(user, 1);
    expect(pressedNumbers("analysisShotNumber")).toEqual(["1", "5"]);
  });

  it("選んだ番号が対象に1つも無ければ「全」として扱い、選び直すと無い番号を忘れる", async () => {
    // Given
    const { user } = await openFiltered();
    await pick(user, "analysisShotNumber", "5");
    await pressDistance(user, 2);
    expect(pressedNumbers("analysisShotNumber")).toEqual([t("analysisAll")]);
    expect(total()).toHaveTextContent(arrows(1));

    // When
    await pick(user, "analysisShotNumber", "2");
    await pressDistance(user, 1);

    // Then
    expect(pressedNumbers("analysisShotNumber")).toEqual(["2"]);
  });

  it("複数の距離では同じ番号の矢を合わせ、小計のみの距離の構成は選択肢に含めない", async () => {
    // Given
    const view = await renderScorecard({
      prepare: (ledger) => {
        const roundId = createRound(ledger);
        ledger.records.addDistance(roundId);
        ledger.records.addDistance(roundId);
        const [, , third] = distancesOf(ledger.records);
        ledger.records.changeDistance(roundId, third.id, {
          config: {
            totalEnds: 12,
            arrowsPerEnd: 3,
            targetFaceId: third.target_face_id,
          },
        });
        ledger.records.changeDistance(roundId, third.id, { mode: "total" });
        write(ledger.records, cellOf(ledger.records, 1, 1), "9");
        write(ledger.records, cellOf(ledger.records, 2, 1), "7");
        write(ledger.records, cellOf(ledger.records, 2, 2), "5");
      },
    });
    await toFilter(view.user);
    await pressDistance(view.user, 2);
    await pressDistance(view.user, 3);

    // When
    await pick(view.user, "analysisShotNumber", "1");

    // Then
    expect(statistics()).toEqual(statisticsOf(2, "8.00", "1.00"));
    expect(filter("analysisEnd").getAllByRole("button")).toHaveLength(7);
  });
});

describe("分布を表示できないとき", () => {
  it("対象に数える矢が無ければ、空の分布に分析できる記録が無いことを示し、エンドと射順の選択は置いたままにする", async () => {
    // Given
    const { user } = await openWith([{}]);

    // When
    await toFilter(user);

    // Then
    expectEmptyDistribution(t("analysisNoShots"));
    expectEmptyTrend(t("analysisNoShots"), sixEnds(1));
    for (const name of ["analysisEnd", "analysisShotNumber"] as const) {
      expect(screen.getByRole("group", { name: t(name) })).toBeInTheDocument();
    }
  });

  it("小計のみの距離は、空の分布に分析できる記録がないことを示し、エンドと射順の選択を置かない", async () => {
    // Given
    const { user } = await openWith([{ changes: { mode: "total" } }]);

    // When
    await toFilter(user);

    // Then
    expectEmptyDistribution(t("analysisNoShots"));
    expectEmptyTrend(t("analysisNoShots"), []);
    for (const name of ["analysisEnd", "analysisShotNumber"] as const) {
      expect(screen.queryByRole("group", { name: t(name) })).toBeNull();
    }
  });

  it("小計のみの距離と素点の距離を選ぶと、素点の分布と推移を示す", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9"] },
      { changes: { mode: "total" } },
    ]);
    await toFilter(user);

    // When
    await pressDistance(user, 2);

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "9")));
  });

  it("的の情報が無い対象は、的を取得できないことを示す", async () => {
    // Given
    const { user } = await openServer(
      serverRound({ id: SERVER_ROUND_ID, faceId: "unknown-face" }),
    );

    // When
    await toAnalysis(user);

    // Then
    const distribution = screen.getByTestId("analysis-distribution");
    expect(
      within(distribution).getByText(t("targetFaceMissing")),
    ).toBeInTheDocument();
  });
});

describe("分析の射手", () => {
  // 射手1が9を2本、射手2が8を1本書いたラウンドを、分析で開く。
  async function openTwoShooters() {
    const view = await renderScorecard({
      prepare: (ledger) => {
        createRound(ledger);
        write(ledger.records, cellOf(ledger.records, 1, 1), "9");
        write(ledger.records, cellOf(ledger.records, 1, 2), "9");
        write(ledger.records, cellOf(ledger.records, 1, 3), "8", 2);
      },
    });
    await toFilter(view.user);
    return view;
  }

  const shooterField = () =>
    screen.getByRole("combobox", { name: t("analysisShooterLabel") });

  async function chooseShooter(user: User, number: number) {
    await user.click(shooterField());
    await user.click(
      await screen.findByRole("option", {
        name: t("shooterLabel", { number: String(number) }),
      }),
    );
  }

  it("矢の射手が1人なら、射手の欄を出さない", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);

    // When
    await toFilter(user);

    // Then
    expect(
      screen.queryByRole("combobox", { name: t("analysisShooterLabel") }),
    ).toBeNull();
  });

  it("矢の射手が2人なら、はじめは「指定なし」で全員の矢を数える", async () => {
    // Given

    // When
    await openTwoShooters();

    // Then
    expect(shooterField()).toHaveTextContent(t("analysisShooterNone"));
    expect(total()).toHaveTextContent(arrows(3));
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "26")));
  });

  it("番号を選ぶと、その射手の矢だけを数え、次に記録する射手は変わらない", async () => {
    // Given
    const { user } = await openTwoShooters();
    const recording = () =>
      screen.getByRole("combobox", { name: t("shooterSelectLabel") });

    // When
    await chooseShooter(user, 2);

    // Then
    expect(total()).toHaveTextContent(arrows(1));
    expect(barLabel("8")).toBe("1");
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "8")));
    expect(trendStats()).toEqual(trendStatsOf("8", "8", "0.00"));
    await toRecord(user);
    expect(recording()).toHaveTextContent(t("shooterLabel", { number: "1" }));
  });

  it("選んだ射手の矢が無くなると、「指定なし」に戻る", async () => {
    // Given
    const { user, records } = await openTwoShooters();
    await chooseShooter(user, 2);

    // When
    act(() => {
      records.setShot(CREATED_ROUND_ID, cellOf(records, 1, 3), null);
    });

    // Then
    expect(total()).toHaveTextContent(arrows(2));
    expect(
      screen.queryByRole("combobox", { name: t("analysisShooterLabel") }),
    ).toBeNull();
  });

  it("サインインしている利用者の番号があっても、はじめは「指定なし」である", async () => {
    // Given
    const round = serverRound({
      id: SERVER_ROUND_ID,
      owners: [USER, OTHER_USER],
      shots: [1, 2].map((shooterNumber) => ({
        end_number: 1,
        shot_number: shooterNumber,
        shooter_number: shooterNumber,
        score_str: "9",
        score_int: 9,
      })),
    });
    const { user } = await openServer(round);

    // When
    await toFilter(user);

    // Then
    expect(shooterField()).toHaveTextContent(t("analysisShooterNone"));
    expect(total()).toHaveTextContent(arrows(2));
  });
});

describe("得点推移", () => {
  it("得点分布の下に置き、はじめは「合計」で、途中のエンドにもエンドの合計を示す", async () => {
    // Given
    const { user } = await openWith([{ scores: ["X", "9"] }]);

    // When
    await toAnalysis(user);

    // Then
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      t("analysisChartHeading"),
      t("analysisTrendHeading"),
    ]);
    expect(
      screen.getByRole("radio", { name: t("analysisTrendMeasure.total") }),
    ).toBeChecked();
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "19")));
    expect(trendItems()[0]).toHaveTextContent("19");
  });

  it("「平均」を選ぶと矢1本あたりの点数を小数第1位まで示し、得点分布の値は変えない", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9", "9", "8"] }]);
    await toAnalysis(user);

    // When
    await choose(user, t("analysisTrendMeasure.average"));

    // Then
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "8.7")));
    expect(barLabel("9")).toBe("2");
    expect(
      screen.getByRole("radio", { name: t("analysisMeasure.count") }),
    ).toBeChecked();
  });

  // 1エンド目が9・9・8(平均8.66…)、2エンド目が9である。表示の丸めた値から求めると、標準偏差は0.15になる。
  it.each([
    ["total" as const, trendStatsOf("26", "9", "8.50")],
    ["average" as const, trendStatsOf("9.0", "8.7", "0.17")],
  ])(
    "下の最高、最低、標準偏差は、切り替えた値のエンドごとの値から、矢の無いエンドを除いて求める(%s)",
    async (measure, expected) => {
      // Given
      const view = await renderScorecard({
        prepare: (ledger) => {
          createRound(ledger);
          const first = cellOf(ledger.records, 1, 1);
          write(ledger.records, first, "9");
          write(ledger.records, { ...first, shotNumber: 2 }, "9");
          write(ledger.records, { ...first, shotNumber: 3 }, "8");
          write(ledger.records, { ...first, endNumber: 2 }, "9");
        },
      });
      await toAnalysis(view.user);

      // When
      await choose(view.user, t(`analysisTrendMeasure.${measure}`));

      // Then
      expect(trendStats()).toEqual(expected);
      // 得点分布の標準偏差は、矢ごとの値のままである。
      expect(screen.getByTestId("analysis-deviation")).toHaveTextContent(
        `${t("analysisDeviation")}0.43`,
      );
    },
  );

  it("選んだ「平均」は記録と分析を切り替えても保ち、書いた点数をすぐ反映する", async () => {
    // Given
    const { user } = await openWith([{ scores: ["9"] }]);
    await toAnalysis(user);
    await choose(user, t("analysisTrendMeasure.average"));
    await toRecord(user);
    await user.click(screen.getByTestId("score-button-8"));

    // When
    await toAnalysis(user);

    // Then
    expect(
      screen.getByRole("radio", { name: t("analysisTrendMeasure.average") }),
    ).toBeChecked();
    expect(trendPoints()).toEqual(pointsOf(sixEnds(1, "8.5")));
  });

  it.each([
    ["続くエンド", [1, 2], 1],
    ["間に矢の無いエンドがある", [1, 3], 0],
  ])("%sの点を結ぶ線は、点の無いエンドで切る", async (_label, ends, lines) => {
    // Given
    const view = await renderScorecard({
      prepare: (ledger) => {
        createRound(ledger);
        for (const endNumber of ends) {
          write(
            ledger.records,
            { ...cellOf(ledger.records, 1, 1), endNumber },
            "9",
          );
        }
      },
    });

    // When
    await toAnalysis(view.user);

    // Then
    expect(trendLines()).toHaveLength(lines);
  });

  it("条件が同じ距離を足すと、射つ順にエンドを並べて距離の番号を示し、エンドの絞り込みはどの距離にも効く", async () => {
    // Given
    const { user } = await openWith([
      { scores: ["9"] },
      { changes: { distance: 50 }, scores: ["8"] },
      { changes: { distance: 70 }, scores: ["7", "7"] },
    ]);
    await toFilter(user);
    const label = (number: number) =>
      trend().queryByText(
        t("analysisTrendDistance", { number: String(number) }),
      );
    expect(label(1)).toBeNull();

    // When
    await pressDistance(user, 3);

    // Then
    expect(trendPoints()).toEqual(
      pointsOf([...sixEnds(1, "9"), ...sixEnds(3, "14")]),
    );
    expect(label(1)).toBeInTheDocument();
    expect(label(3)).toBeInTheDocument();
    expect(trendStats()).toEqual(trendStatsOf("14", "9", "2.50"));
    await pick(user, "analysisEnd", "1");
    expect(trendPoints()).toEqual(
      pointsOf([
        ["1-1", "9"],
        ["3-1", "14"],
      ]),
    );
  });
});
